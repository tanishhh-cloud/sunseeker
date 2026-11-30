import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import {
  Sun,
  Cpu,
  CircuitBoard,
  BookOpen,
  Sliders,
  GitBranch,
  Gauge,
  FlaskConical,
  Settings,
  Play,
  Pause,
  RotateCcw,
  StepForward,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Zap,
  Activity,
  Terminal,
  Menu,
  X,
  ChevronRight,
  ChevronLeft,
  Download,
  Trash2,
  Wifi,
  Radio,
  Info,
  Compass,
  ArrowRight,
  Power,
  ShieldAlert,
  Clock,
  Check,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  ComposedChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ReferenceArea,
} from 'recharts';

// ============================================================================
// 1. TYPES, CONSTANTS & HARDWARE SPECIFICATIONS
// ============================================================================

type NavSection =
  | 'overview'
  | 'simulator'
  | 'circuit'
  | 'guide'
  | 'config'
  | 'algorithm'
  | 'instruments'
  | 'experiments'
  | 'settings';

type AdcAttenuation = '0dB' | '2.5dB' | '6dB' | '11dB';
type ServoModel = 'SG90' | 'MG996R';
type ServoPowerSource = 'EXTERNAL_5V' | 'ESP32_3V3';
type AlgoPhase =
  | 'IDLE'
  | 'INIT_CENTER'
  | 'COARSE_PROBE'
  | 'COARSE_SCAN'
  | 'FINE_INIT'
  | 'FINE_SCAN'
  | 'LOCKING'
  | 'LOCKED';

interface SystemConfig {
  esp32: {
    boardType: string;
    pins: {
      voltageSensor: number;
      servoSignal: number;
      oledSda: number;
      oledScl: number;
    };
    adcAttenuation: AdcAttenuation;
    adcResolution: 9 | 10 | 11 | 12;
    wifiSsid: string;
    wifiMode: 'OFF' | 'STA' | 'AP';
  };
  solarPanel: {
    ratedVoltage: number;
    voc: number;
    ratedCurrent: number;
    panelSize: string;
    loadResistance: number;
    calibrationFactor: number;
  };
  voltageSensor: {
    maxInputVoltage: number;
    dividerRatio: number;
    calibrationOffset: number;
    calibrationMultiplier: number;
    adcSafetyThreshold: number;
  };
  servo: {
    model: ServoModel;
    minAngle: number;
    maxAngle: number;
    initialAngle: number;
    rotationSpeed: number;
    powerSource: ServoPowerSource;
    commonGnd: boolean;
  };
  tracking: {
    coarseStep: number;
    fineStep: number;
    scanIntervalMs: number;
    averagingSamples: number;
    stabilizationDelayMs: number;
    voltageTolerance: number;
  };
  hardwareLink: {
    mode: 'SIMULATION' | 'HARDWARE_FUTURE';
    esp32Ip: string;
    endpoint: string;
  };
  ui: {
    showGrid: boolean;
    slowMotion: boolean;
  };
}

interface WireStates {
  w_panel_vcc: boolean;
  w_panel_gnd: boolean;
  w_vs_sig: boolean;
  w_vs_gnd: boolean;
  w_servo_sig: boolean;
  w_servo_pwr: boolean;
  w_servo_gnd: boolean;
  w_oled_sda: boolean;
  w_oled_scl: boolean;
  w_oled_vcc: boolean;
  w_oled_gnd: boolean;
  w_common_gnd: boolean;
}

interface NodePositions {
  [key: string]: { x: number; y: number };
}

interface PhysicsReading {
  irradiance: number;
  vOcEff: number;
  rInt: number;
  vPanelTrue: number;
  currentA: number;
  powerW: number;
  vAdcPinRaw: number;
  vAdcPinClamped: number;
  adcMaxV: number;
  adcRawCode: number;
  adcMaxCode: number;
  measuredVoltage: number;
  circuitClosed: boolean;
}

interface DrcIssue {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  component: string;
  title: string;
  detail: string;
  recommendation: string;
}

interface ScanPoint {
  step: number;
  angle: number;
  voltage: number;
  powerMw: number;
  phase: AlgoPhase;
  timestamp: string;
  deltaV: number;
}

interface TimePoint {
  t: string;
  angle: number;
  voltage: number;
  powerMw: number;
}

interface SerialLogEntry {
  id: number;
  time: string;
  level: 'SYS' | 'SCAN' | 'LOCK' | 'WARN' | 'ERR';
  message: string;
}

interface AlgoState {
  phase: AlgoPhase;
  scanDir: 1 | -1;
  prevVoltage: number;
  bestCoarseAngle: number;
  bestCoarseVoltage: number;
  bestAngle: number;
  bestVoltage: number;
  fineStartAngle: number;
  fineEndAngle: number;
  stepCount: number;
  lastNote: string;
}

interface ExperimentRecord {
  id: string;
  expId: string;
  title: string;
  timestamp: string;
  initialConditions: string;
  measuredVoltage: number;
  measuredAngle: number;
  calculatedPowerMw: number;
  expectedSummary: string;
  conclusion: string;
  passed: boolean;
}

const STORAGE_KEY_CONFIG = 'sunseeker_lab_config_v1';
const STORAGE_KEY_EXPERIMENTS = 'sunseeker_lab_experiments_v1';

const ADC_ATTENUATION_MAX_V: Record<AdcAttenuation, number> = {
  '0dB': 1.1,
  '2.5dB': 1.5,
  '6dB': 2.2,
  '11dB': 3.3,
};

const ESP32_INPUT_ONLY_PINS = new Set([34, 35, 36, 39]);
const ESP32_ADC1_PINS = new Set([32, 33, 34, 35, 36, 39]);
const ESP32_ADC2_PINS = new Set([0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);

const ESP32_GPIO_LIST = [
  { pin: 36, label: 'GPIO36 (VP / ADC1_0 / In-Only)' },
  { pin: 39, label: 'GPIO39 (VN / ADC1_3 / In-Only)' },
  { pin: 34, label: 'GPIO34 (ADC1_6 / In-Only)' },
  { pin: 35, label: 'GPIO35 (ADC1_7 / In-Only)' },
  { pin: 32, label: 'GPIO32 (ADC1_4 / I/O)' },
  { pin: 33, label: 'GPIO33 (ADC1_5 / I/O)' },
  { pin: 25, label: 'GPIO25 (DAC1 / ADC2_8)' },
  { pin: 26, label: 'GPIO26 (DAC2 / ADC2_9)' },
  { pin: 27, label: 'GPIO27 (ADC2_7 / PWM)' },
  { pin: 14, label: 'GPIO14 (ADC2_6 / PWM)' },
  { pin: 13, label: 'GPIO13 (ADC2_4 / PWM)' },
  { pin: 23, label: 'GPIO23 (VSPI MOSI / PWM)' },
  { pin: 22, label: 'GPIO22 (I2C SCL default)' },
  { pin: 21, label: 'GPIO21 (I2C SDA default)' },
  { pin: 19, label: 'GPIO19 (VSPI MISO / PWM)' },
  { pin: 18, label: 'GPIO18 (PWM / Servo default)' },
  { pin: 5, label: 'GPIO5 (PWM / Strapping)' },
  { pin: 17, label: 'GPIO17 (TX2 / PWM)' },
  { pin: 16, label: 'GPIO16 (RX2 / PWM)' },
  { pin: 4, label: 'GPIO4 (ADC2_0 / PWM)' },
];

const DEFAULT_CONFIG: SystemConfig = {
  esp32: {
    boardType: 'ESP32 DevKit V1 (30-Pin)',
    pins: {
      voltageSensor: 34,
      servoSignal: 18,
      oledSda: 21,
      oledScl: 22,
    },
    adcAttenuation: '11dB',
    adcResolution: 12,
    wifiSsid: 'SUNSEEKER-LAB',
    wifiMode: 'OFF',
  },
  solarPanel: {
    ratedVoltage: 6.0,
    voc: 7.2,
    ratedCurrent: 0.5,
    panelSize: '110 × 60 mm (6V Monocrystalline)',
    loadResistance: 20,
    calibrationFactor: 1.0,
  },
  voltageSensor: {
    maxInputVoltage: 25.0,
    dividerRatio: 5.0,
    calibrationOffset: 0.0,
    calibrationMultiplier: 1.0,
    adcSafetyThreshold: 3.3,
  },
  servo: {
    model: 'SG90',
    minAngle: 20,
    maxAngle: 160,
    initialAngle: 90,
    rotationSpeed: 60,
    powerSource: 'EXTERNAL_5V',
    commonGnd: true,
  },
  tracking: {
    coarseStep: 10,
    fineStep: 2,
    scanIntervalMs: 420,
    averagingSamples: 5,
    stabilizationDelayMs: 120,
    voltageTolerance: 0.015,
  },
  hardwareLink: {
    mode: 'SIMULATION',
    esp32Ip: '192.168.4.1',
    endpoint: '/api/v1/telemetry',
  },
  ui: {
    showGrid: true,
    slowMotion: false,
  },
};

const DEFAULT_WIRES: WireStates = {
  w_panel_vcc: true,
  w_panel_gnd: true,
  w_vs_sig: true,
  w_vs_gnd: true,
  w_servo_sig: true,
  w_servo_pwr: true,
  w_servo_gnd: true,
  w_oled_sda: true,
  w_oled_scl: true,
  w_oled_vcc: true,
  w_oled_gnd: true,
  w_common_gnd: true,
};

const DEFAULT_NODE_POSITIONS: NodePositions = {
  solarPanel: { x: 45, y: 55 },
  voltageSensor: { x: 55, y: 270 },
  esp32: { x: 355, y: 120 },
  oled: { x: 675, y: 55 },
  servo: { x: 675, y: 255 },
  power5v: { x: 675, y: 425 },
  gndRail: { x: 355, y: 445 },
};

const INITIAL_ALGO_STATE: AlgoState = {
  phase: 'IDLE',
  scanDir: 1,
  prevVoltage: 0,
  bestCoarseAngle: 90,
  bestCoarseVoltage: 0,
  bestAngle: 90,
  bestVoltage: 0,
  fineStartAngle: 80,
  fineEndAngle: 100,
  stepCount: 0,
  lastNote: 'System idle. Ready to begin voltage-based sweep from 90°.',
};

// ============================================================================
// 2. DETERMINISTIC PHYSICS ENGINE & ELECTRICAL VALIDATION (DRC)
// ============================================================================

function computeSolarPhysics(
  sunAngle: number,
  sunIntensity: number,
  panelAngle: number,
  config: SystemConfig,
  wires: WireStates
): PhysicsReading {
  const { ratedVoltage, voc, ratedCurrent, loadResistance, calibrationFactor } =
    config.solarPanel;
  const { dividerRatio, calibrationOffset, calibrationMultiplier } =
    config.voltageSensor;
  const { adcAttenuation, adcResolution } = config.esp32;

  const delta = Math.abs(panelAngle - sunAngle);
  const cosTerm = Math.max(0, Math.cos((delta * Math.PI) / 180));
  const irradiance =
    sunIntensity * (0.04 + 0.96 * Math.pow(cosTerm, 1.35));

  const vOcEff = voc * (Math.log(1 + 12 * irradiance) / Math.log(13));
  const rInt =
    ((voc - ratedVoltage) / Math.max(0.05, ratedCurrent)) /
    Math.max(0.08, irradiance);

  const safeLoad = Math.max(1, loadResistance);
  const vPanelTrue =
    vOcEff * (safeLoad / (safeLoad + rInt)) * calibrationFactor;
  const currentA = vPanelTrue / safeLoad;
  const powerW = (vPanelTrue * vPanelTrue) / safeLoad;

  const circuitClosed =
    wires.w_panel_vcc &&
    wires.w_panel_gnd &&
    wires.w_vs_sig &&
    wires.w_vs_gnd;

  const adcMaxV = ADC_ATTENUATION_MAX_V[adcAttenuation];
  const safeDivider = Math.max(0.5, dividerRatio);
  const vAdcPinRaw = circuitClosed ? vPanelTrue / safeDivider : 0;
  const vAdcPinClamped = Math.min(adcMaxV, Math.max(0, vAdcPinRaw));

  const adcMaxCode = (1 << adcResolution) - 1;
  const adcRawCode = Math.round((vAdcPinClamped / adcMaxV) * adcMaxCode);
  const quantizedAdcV = (adcRawCode / adcMaxCode) * adcMaxV;

  const measuredVoltage = circuitClosed
    ? Math.max(
        0,
        quantizedAdcV * safeDivider * calibrationMultiplier + calibrationOffset
      )
    : 0;

  return {
    irradiance,
    vOcEff,
    rInt,
    vPanelTrue,
    currentA,
    powerW,
    vAdcPinRaw,
    vAdcPinClamped,
    adcMaxV,
    adcRawCode,
    adcMaxCode,
    measuredVoltage,
    circuitClosed,
  };
}

function runElectricalDRC(
  config: SystemConfig,
  wires: WireStates,
  physics: PhysicsReading
): DrcIssue[] {
  const issues: DrcIssue[] = [];
  const { pins } = config.esp32;
  const { maxInputVoltage, dividerRatio, adcSafetyThreshold } =
    config.voltageSensor;

  // 1. Servo power rail check
  if (config.servo.powerSource === 'ESP32_3V3') {
    issues.push({
      id: 'servo-3v3',
      severity: 'CRITICAL',
      component: 'Servo Motor',
      title: 'Servo Powered from ESP32 3.3V Rail',
      detail: `${config.servo.model} stall current (${
        config.servo.model === 'SG90' ? '~550mA' : '~1.5A–2.5A'
      }) exceeds the ESP32 onboard AMS1117 3.3V regulator capacity, causing brownout resets or thermal damage.`,
      recommendation:
        'Connect Servo VCC to the External Regulated 5V Supply and share a Common GND with ESP32.',
    });
  }

  // 2. Common ground check
  if (!config.servo.commonGnd || !wires.w_common_gnd) {
    issues.push({
      id: 'common-gnd',
      severity: 'CRITICAL',
      component: 'Power & Ground',
      title: 'Missing Common Ground Reference',
      detail:
        'The External 5V supply GND and ESP32 GND are not tied together. PWM control pulses have no return path, causing erratic servo jitter or total unresponsiveness.',
      recommendation:
        'Tie External 5V Supply GND directly to ESP32 GND on the common ground rail.',
    });
  }

  // 3. Voltage Sensor 0-25V 5:1 divider safety check
  const maxSensorOutputV = maxInputVoltage / Math.max(0.5, dividerRatio);
  if (physics.vAdcPinRaw > adcSafetyThreshold) {
    issues.push({
      id: 'adc-live-overvoltage',
      severity: 'CRITICAL',
      component: 'Voltage Sensor / ADC',
      title: `Live ADC Over-Voltage (${physics.vAdcPinRaw.toFixed(2)}V > ${adcSafetyThreshold.toFixed(1)}V)`,
      detail: `Current voltage at GPIO${pins.voltageSensor} exceeds the ESP32 ADC safe input threshold (${adcSafetyThreshold.toFixed(1)}V). Permanent GPIO/ADC silicon damage risk!`,
      recommendation:
        'Increase voltage divider ratio, lower solar panel input voltage, or add a 3.3V Schottky/Zener clamp.',
    });
  } else if (maxSensorOutputV > adcSafetyThreshold) {
    issues.push({
      id: 'adc-rated-warning',
      severity: 'WARNING',
      component: '0–25V Voltage Sensor',
      title: `5:1 Divider Exceeds 3.3V at Max Rating (${maxSensorOutputV.toFixed(2)}V @ ${maxInputVoltage}V)`,
      detail: `A standard 0–25V module (30kΩ / 7.5kΩ, 5:1 ratio) outputs ${maxSensorOutputV.toFixed(
        2
      )}V at ${maxInputVoltage}V input—designed for 5V Arduinos, NOT safe for 3.3V ESP32 ADC. Safe with a 6V panel (${physics.vAdcPinRaw.toFixed(
        2
      )}V live), but unprotected above ${(adcSafetyThreshold * dividerRatio).toFixed(1)}V.`,
      recommendation: `Limit input to ≤ ${(adcSafetyThreshold * dividerRatio).toFixed(
        1
      )}V, add a 3.3V Zener protection diode, or increase divider ratio to ≥ ${(
        maxInputVoltage / adcSafetyThreshold
      ).toFixed(1)}:1.`,
    });
  }

  // 4. Input-only GPIO check for output peripherals
  const outputAssignments = [
    { name: 'Servo Signal (PWM)', pin: pins.servoSignal },
    { name: 'OLED I2C SDA', pin: pins.oledSda },
    { name: 'OLED I2C SCL', pin: pins.oledScl },
  ];
  outputAssignments.forEach(({ name, pin }) => {
    if (ESP32_INPUT_ONLY_PINS.has(pin)) {
      issues.push({
        id: `input-only-${name}-${pin}`,
        severity: 'CRITICAL',
        component: name,
        title: `GPIO${pin} is Input-Only on ESP32`,
        detail: `GPIOs 34, 35, 36, and 39 lack output drivers and internal pull-ups. Assigning ${name} to GPIO${pin} will fail.`,
        recommendation:
          'Reassign to a bidirectional GPIO (e.g., GPIO18 for Servo, GPIO21/22 for OLED I2C).',
      });
    }
  });

  // 5. ADC pin capability check
  if (
    !ESP32_ADC1_PINS.has(pins.voltageSensor) &&
    !ESP32_ADC2_PINS.has(pins.voltageSensor)
  ) {
    issues.push({
      id: 'non-adc-pin',
      severity: 'CRITICAL',
      component: 'Voltage Sensor',
      title: `GPIO${pins.voltageSensor} Has No Analog ADC Channel`,
      detail: `GPIO${pins.voltageSensor} is digital-only and cannot read the analog output of the voltage sensor.`,
      recommendation: 'Move Voltage Sensor signal to an ADC1 pin such as GPIO34 or GPIO35.',
    });
  } else if (
    ESP32_ADC2_PINS.has(pins.voltageSensor) &&
    config.esp32.wifiMode !== 'OFF'
  ) {
    issues.push({
      id: 'adc2-wifi-conflict',
      severity: 'WARNING',
      component: 'Voltage Sensor / Wi-Fi',
      title: `ADC2 Conflict on GPIO${pins.voltageSensor} with Wi-Fi Active`,
      detail:
        'ESP32 ADC2 channels cannot be read reliably while the Wi-Fi radio is enabled.',
      recommendation: 'Use an ADC1 pin (GPIO32–39, default GPIO34) for uninterrupted readings.',
    });
  }

  // 6. Duplicate GPIO pin check
  const pinMap: Record<number, string[]> = {};
  [
    { name: 'Voltage Sensor', pin: pins.voltageSensor },
    { name: 'Servo Signal', pin: pins.servoSignal },
    { name: 'OLED SDA', pin: pins.oledSda },
    { name: 'OLED SCL', pin: pins.oledScl },
  ].forEach(({ name, pin }) => {
    if (!pinMap[pin]) pinMap[pin] = [];
    pinMap[pin].push(name);
  });
  Object.entries(pinMap).forEach(([pin, names]) => {
    if (names.length > 1) {
      issues.push({
        id: `dup-pin-${pin}`,
        severity: 'CRITICAL',
        component: 'ESP32 Pinout',
        title: `GPIO${pin} Pin Collision (${names.join(' & ')})`,
        detail: `Multiple peripherals are assigned to GPIO${pin}, causing bus contention and invalid signals.`,
        recommendation: 'Assign a unique GPIO pin to each peripheral.',
      });
    }
  });

  // 7. Disconnected wire checks
  if (!wires.w_panel_vcc || !wires.w_panel_gnd || !wires.w_vs_sig || !wires.w_vs_gnd) {
    issues.push({
      id: 'open-voltage-path',
      severity: 'WARNING',
      component: 'Voltage Measurement Path',
      title: 'Open Circuit in Solar Voltage Sense Path',
      detail:
        'One or more wires between the Solar Panel, Voltage Sensor, and ESP32 ADC are disconnected. Measured voltage reads 0.00V.',
      recommendation: 'Reconnect all Solar Panel and Voltage Sensor wires in Circuit Lab.',
    });
  }

  if (!wires.w_oled_sda || !wires.w_oled_scl || !wires.w_oled_vcc || !wires.w_oled_gnd) {
    issues.push({
      id: 'open-oled',
      severity: 'WARNING',
      component: 'SSD1306 OLED',
      title: 'OLED I2C / Power Connection Incomplete',
      detail:
        'The SSD1306 display requires VCC (3.3V), GND, SDA, and SCL to initialize over I2C (0x3C).',
      recommendation: 'Reconnect OLED wires in Circuit Lab to restore display output.',
    });
  }

  if (!wires.w_servo_sig || !wires.w_servo_pwr || !wires.w_servo_gnd) {
    issues.push({
      id: 'open-servo',
      severity: 'WARNING',
      component: 'Servo Motor',
      title: 'Servo Control or Power Wire Disconnected',
      detail:
        'The servo motor cannot actuate without valid PWM Signal, 5V Power, and Ground wires.',
      recommendation: 'Reconnect Servo wires in Circuit Lab.',
    });
  }

  return issues;
}

// ============================================================================
// 3. SHARED APPLICATION CONTEXT & SIMULATION STATE
// ============================================================================

interface SunseekerContextValue {
  activeSection: NavSection;
  setActiveSection: (s: NavSection) => void;
  config: SystemConfig;
  setConfig: React.Dispatch<React.SetStateAction<SystemConfig>>;
  resetConfig: () => void;
  wires: WireStates;
  setWires: React.Dispatch<React.SetStateAction<WireStates>>;
  nodePositions: NodePositions;
  setNodePositions: React.Dispatch<React.SetStateAction<NodePositions>>;
  resetCircuit: () => void;
  sunAngle: number;
  setSunAngle: (a: number) => void;
  sunIntensity: number;
  setSunIntensity: (i: number) => void;
  sunPreset: 'MORNING' | 'NOON' | 'EVENING' | 'CUSTOM';
  applySunPreset: (p: 'MORNING' | 'NOON' | 'EVENING' | 'CUSTOM') => void;
  sunAutoSweep: boolean;
  setSunAutoSweep: React.Dispatch<React.SetStateAction<boolean>>;
  panelAngle: number;
  setPanelAngleManual: (a: number) => void;
  physics: PhysicsReading;
  drcIssues: DrcIssue[];
  algoState: AlgoState;
  isTrackingRunning: boolean;
  startTracking: () => void;
  pauseTracking: () => void;
  stepTracking: () => void;
  resetTracking: () => void;
  scanHistory: ScanPoint[];
  timeSeries: TimePoint[];
  serialLogs: SerialLogEntry[];
  clearSerialLogs: () => void;
  addSerialLog: (level: SerialLogEntry['level'], message: string) => void;
  experiments: ExperimentRecord[];
  runExperiment: (expId: string) => void;
  clearExperiments: () => void;
}

const SunseekerContext = createContext<SunseekerContextValue | null>(null);

function useSunseeker() {
  const ctx = useContext(SunseekerContext);
  if (!ctx) throw new Error('useSunseeker must be used within SunseekerProvider');
  return ctx;
}

function formatTimeMs() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function formatTimeShort() {
  const d = new Date();
  return `${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

const SunseekerProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [activeSection, setActiveSection] = useState<NavSection>('overview');

  const [config, setConfig] = useState<SystemConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CONFIG);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_CONFIG,
          ...parsed,
          esp32: { ...DEFAULT_CONFIG.esp32, ...(parsed.esp32 || {}) },
          solarPanel: { ...DEFAULT_CONFIG.solarPanel, ...(parsed.solarPanel || {}) },
          voltageSensor: {
            ...DEFAULT_CONFIG.voltageSensor,
            ...(parsed.voltageSensor || {}),
          },
          servo: { ...DEFAULT_CONFIG.servo, ...(parsed.servo || {}) },
          tracking: { ...DEFAULT_CONFIG.tracking, ...(parsed.tracking || {}) },
          hardwareLink: {
            ...DEFAULT_CONFIG.hardwareLink,
            ...(parsed.hardwareLink || {}),
          },
          ui: { ...DEFAULT_CONFIG.ui, ...(parsed.ui || {}) },
        };
      }
    } catch {
      // Fallback to defaults if localStorage is unavailable
    }
    return DEFAULT_CONFIG;
  });

  const [wires, setWires] = useState<WireStates>(DEFAULT_WIRES);
  const [nodePositions, setNodePositions] = useState<NodePositions>(
    DEFAULT_NODE_POSITIONS
  );

  // Sun & Panel State
  const [sunAngle, setSunAngleRaw] = useState<number>(62);
  const [sunIntensity, setSunIntensityRaw] = useState<number>(0.88);
  const [sunPreset, setSunPreset] = useState<
    'MORNING' | 'NOON' | 'EVENING' | 'CUSTOM'
  >('CUSTOM');
  const [sunAutoSweep, setSunAutoSweep] = useState<boolean>(false);
  const [panelAngle, setPanelAngle] = useState<number>(90);

  // Tracking State
  const [algoState, setAlgoState] = useState<AlgoState>(INITIAL_ALGO_STATE);
  const [isTrackingRunning, setIsTrackingRunning] = useState<boolean>(false);
  const [scanHistory, setScanHistory] = useState<ScanPoint[]>([]);
  const [timeSeries, setTimeSeries] = useState<TimePoint[]>([]);

  // Logs
  const logIdRef = useRef<number>(1);
  const [serialLogs, setSerialLogs] = useState<SerialLogEntry[]>([
    {
      id: 1,
      time: formatTimeMs(),
      level: 'SYS',
      message:
        'SUNSEEKER ESP32-WROOM-32 Booted | ADC=GPIO34 (12-bit, 11dB) | Servo=GPIO18 | OLED=I2C(21,22)',
    },
  ]);

  // Experiment History
  const [experiments, setExperiments] = useState<ExperimentRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_EXPERIMENTS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [];
  });

  // Persist config & experiments
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_EXPERIMENTS, JSON.stringify(experiments));
    } catch {
      // ignore
    }
  }, [experiments]);

  const addSerialLog = useCallback(
    (level: SerialLogEntry['level'], message: string) => {
      logIdRef.current += 1;
      const entry: SerialLogEntry = {
        id: logIdRef.current,
        time: formatTimeMs(),
        level,
        message,
      };
      setSerialLogs((prev) => [...prev.slice(-149), entry]);
    },
    []
  );

  const clearSerialLogs = useCallback(() => {
    setSerialLogs([]);
  }, []);

  // Derived Physics & DRC
  const physics = useMemo(
    () => computeSolarPhysics(sunAngle, sunIntensity, panelAngle, config, wires),
    [sunAngle, sunIntensity, panelAngle, config, wires]
  );

  const drcIssues = useMemo(
    () => runElectricalDRC(config, wires, physics),
    [config, wires, physics]
  );

  // Record live time-series whenever voltage or angle updates
  useEffect(() => {
    setTimeSeries((prev) => {
      const nextPoint: TimePoint = {
        t: formatTimeShort(),
        angle: Number(panelAngle.toFixed(1)),
        voltage: Number(physics.measuredVoltage.toFixed(3)),
        powerMw: Number((physics.powerW * 1000).toFixed(1)),
      };
      return [...prev.slice(-49), nextPoint];
    });
  }, [panelAngle, physics.measuredVoltage, physics.powerW]);

  // Sun setters
  const setSunAngle = useCallback((a: number) => {
    setSunAngleRaw(Math.max(20, Math.min(160, a)));
    setSunPreset('CUSTOM');
  }, []);

  const setSunIntensity = useCallback((i: number) => {
    setSunIntensityRaw(Math.max(0.05, Math.min(1.0, i)));
    setSunPreset('CUSTOM');
  }, []);

  const applySunPreset = useCallback(
    (p: 'MORNING' | 'NOON' | 'EVENING' | 'CUSTOM') => {
      setSunPreset(p);
      if (p === 'MORNING') {
        setSunAngleRaw(45);
        setSunIntensityRaw(0.65);
        addSerialLog('SYS', 'Sun preset set: MORNING (45°, 65% irradiance)');
      } else if (p === 'NOON') {
        setSunAngleRaw(90);
        setSunIntensityRaw(1.0);
        addSerialLog('SYS', 'Sun preset set: NOON (90°, 100% irradiance)');
      } else if (p === 'EVENING') {
        setSunAngleRaw(135);
        setSunIntensityRaw(0.6);
        addSerialLog('SYS', 'Sun preset set: EVENING (135°, 60% irradiance)');
      }
    },
    [addSerialLog]
  );

  // Sun Auto-Sweep Animation
  const sunSweepDirRef = useRef<1 | -1>(1);
  useEffect(() => {
    if (!sunAutoSweep) return;
    const id = window.setInterval(() => {
      setSunAngleRaw((prev) => {
        let next = prev + sunSweepDirRef.current * 1.2;
        if (next >= 155) {
          next = 155;
          sunSweepDirRef.current = -1;
        } else if (next <= 25) {
          next = 25;
          sunSweepDirRef.current = 1;
        }
        return Number(next.toFixed(1));
      });
    }, 180);
    return () => window.clearInterval(id);
  }, [sunAutoSweep]);

  const setPanelAngleManual = useCallback(
    (a: number) => {
      const clamped = Math.max(
        config.servo.minAngle,
        Math.min(config.servo.maxAngle, a)
      );
      setIsTrackingRunning(false);
      setPanelAngle(clamped);
      setAlgoState((prev) => ({
        ...prev,
        phase: 'IDLE',
        lastNote: `Manual override to ${clamped}°.`,
      }));
    },
    [config.servo.minAngle, config.servo.maxAngle]
  );

  // Keep refs for tracking state machine so interval ticks read fresh state
  const stateRef = useRef({
    panelAngle,
    sunAngle,
    sunIntensity,
    config,
    wires,
    algoState,
  });
  useEffect(() => {
    stateRef.current = {
      panelAngle,
      sunAngle,
      sunIntensity,
      config,
      wires,
      algoState,
    };
  }, [panelAngle, sunAngle, sunIntensity, config, wires, algoState]);

  // Genuine Voltage-Based Tracking Algorithm (NEVER reads sunAngle to steer!)
  const stepTracking = useCallback(() => {
    const {
      panelAngle: currAngle,
      sunAngle: sAngle,
      sunIntensity: sInt,
      config: cfg,
      wires: w,
      algoState: st,
    } = stateRef.current;

    const { minAngle, maxAngle, initialAngle } = cfg.servo;
    const { coarseStep, fineStep, voltageTolerance } = cfg.tracking;

    // Check if servo is electrically unable to move
    if (!w.w_servo_sig || !w.w_servo_pwr || !w.w_servo_gnd) {
      addSerialLog(
        'ERR',
        'Servo actuator wire disconnected! Reconnect in Circuit Lab.'
      );
      setIsTrackingRunning(false);
      return;
    }
    if (!cfg.servo.commonGnd || !w.w_common_gnd) {
      addSerialLog(
        'WARN',
        'Common GND missing! Servo PWM reference unreliable (continuing simulation with warning).'
      );
    }

    const measureAt = (angle: number) =>
      computeSolarPhysics(sAngle, sInt, angle, cfg, w);

    const recordScan = (
      angle: number,
      reading: PhysicsReading,
      phase: AlgoPhase,
      prevV: number,
      stepIdx: number
    ) => {
      const point: ScanPoint = {
        step: stepIdx,
        angle,
        voltage: Number(reading.measuredVoltage.toFixed(3)),
        powerMw: Number((reading.powerW * 1000).toFixed(1)),
        phase,
        timestamp: formatTimeMs(),
        deltaV: Number((reading.measuredVoltage - prevV).toFixed(3)),
      };
      setScanHistory((prev) => [...prev, point]);
    };

    // State Transitions
    if (st.phase === 'IDLE' || st.phase === 'LOCKED') {
      const startAngle = Math.max(minAngle, Math.min(maxAngle, initialAngle));
      setScanHistory([]);
      setPanelAngle(startAngle);
      setAlgoState({
        ...INITIAL_ALGO_STATE,
        phase: 'INIT_CENTER',
        bestCoarseAngle: startAngle,
        bestAngle: startAngle,
        stepCount: 0,
        lastNote: `Moved to initial reference angle ${startAngle}°. Ready to sample V0.`,
      });
      addSerialLog(
        'SYS',
        `[TRACK] Start voltage-based search. Centering servo to ${startAngle}°.`
      );
      return;
    }

    if (st.phase === 'INIT_CENTER') {
      const reading = measureAt(currAngle);
      const v0 = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'INIT_CENTER', v0, nextStep);

      const probeAngle = Math.min(maxAngle, currAngle + coarseStep);
      setPanelAngle(probeAngle);
      setAlgoState({
        ...st,
        phase: 'COARSE_PROBE',
        scanDir: 1,
        prevVoltage: v0,
        bestCoarseAngle: currAngle,
        bestCoarseVoltage: v0,
        bestAngle: currAngle,
        bestVoltage: v0,
        stepCount: nextStep,
        lastNote: `Sampled V0=${v0.toFixed(2)}V at ${currAngle}°. Probing +${coarseStep}° → ${probeAngle}°.`,
      });
      addSerialLog(
        'SCAN',
        `[INIT] Angle=${currAngle}° | V=${v0.toFixed(3)}V | ADC=${reading.adcRawCode} | Probing ${probeAngle}°`
      );
      return;
    }

    if (st.phase === 'COARSE_PROBE') {
      const reading = measureAt(currAngle);
      const v1 = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'COARSE_PROBE', st.prevVoltage, nextStep);

      if (v1 > st.prevVoltage + voltageTolerance) {
        // Positive direction yields higher voltage -> keep scanning +1
        const nextAngle = Math.min(maxAngle, currAngle + coarseStep);
        const atLimit = nextAngle === currAngle;
        if (atLimit) {
          const fineStart = Math.max(minAngle, currAngle - coarseStep);
          const fineEnd = Math.min(maxAngle, currAngle + coarseStep);
          setPanelAngle(fineStart);
          setAlgoState({
            ...st,
            phase: 'FINE_INIT',
            prevVoltage: v1,
            bestCoarseAngle: currAngle,
            bestCoarseVoltage: v1,
            bestAngle: currAngle,
            bestVoltage: v1,
            fineStartAngle: fineStart,
            fineEndAngle: fineEnd,
            stepCount: nextStep,
            lastNote: `Upper limit hit at ${currAngle}° (V=${v1.toFixed(2)}V). Starting fine scan [${fineStart}°..${fineEnd}°].`,
          });
        } else {
          setPanelAngle(nextAngle);
          setAlgoState({
            ...st,
            phase: 'COARSE_SCAN',
            scanDir: 1,
            prevVoltage: v1,
            bestCoarseAngle: currAngle,
            bestCoarseVoltage: v1,
            bestAngle: currAngle,
            bestVoltage: v1,
            stepCount: nextStep,
            lastNote: `Voltage rose (+${(v1 - st.prevVoltage).toFixed(3)}V). Continuing +${coarseStep}° → ${nextAngle}°.`,
          });
        }
        addSerialLog(
          'SCAN',
          `[PROBE+] Angle=${currAngle}° | V=${v1.toFixed(3)}V > V0=${st.prevVoltage.toFixed(3)}V | Dir=+1`
        );
      } else {
        // Voltage did not increase -> reverse direction and test -coarseStep from initial
        const reverseAngle = Math.max(
          minAngle,
          st.bestCoarseAngle - coarseStep
        );
        const updatedBestV = Math.max(st.bestCoarseVoltage, v1);
        const updatedBestA =
          v1 > st.bestCoarseVoltage ? currAngle : st.bestCoarseAngle;
        setPanelAngle(reverseAngle);
        setAlgoState({
          ...st,
          phase: 'COARSE_SCAN',
          scanDir: -1,
          prevVoltage: st.bestCoarseVoltage,
          bestCoarseAngle: updatedBestA,
          bestCoarseVoltage: updatedBestV,
          bestAngle: updatedBestA,
          bestVoltage: updatedBestV,
          stepCount: nextStep,
          lastNote: `Voltage dropped (${v1.toFixed(2)}V vs ${st.prevVoltage.toFixed(2)}V). Reversing scan to ${reverseAngle}°.`,
        });
        addSerialLog(
          'SCAN',
          `[PROBE-] Angle=${currAngle}° | V=${v1.toFixed(3)}V <= V0=${st.prevVoltage.toFixed(3)}V | Reversing Dir=-1 → ${reverseAngle}°`
        );
      }
      return;
    }

    if (st.phase === 'COARSE_SCAN') {
      const reading = measureAt(currAngle);
      const vCurr = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'COARSE_SCAN', st.prevVoltage, nextStep);

      const newBestV = vCurr > st.bestCoarseVoltage ? vCurr : st.bestCoarseVoltage;
      const newBestA =
        vCurr > st.bestCoarseVoltage ? currAngle : st.bestCoarseAngle;

      const improving = vCurr > st.prevVoltage + voltageTolerance;
      const nextAngle = currAngle + st.scanDir * coarseStep;
      const inBounds = nextAngle >= minAngle && nextAngle <= maxAngle;

      if (improving && inBounds) {
        setPanelAngle(nextAngle);
        setAlgoState({
          ...st,
          phase: 'COARSE_SCAN',
          prevVoltage: vCurr,
          bestCoarseAngle: newBestA,
          bestCoarseVoltage: newBestV,
          bestAngle: newBestA,
          bestVoltage: newBestV,
          stepCount: nextStep,
          lastNote: `Coarse scan ${st.scanDir > 0 ? '+' : '-'}${coarseStep}°: V=${vCurr.toFixed(2)}V at ${currAngle}°. Stepping to ${nextAngle}°.`,
        });
        addSerialLog(
          'SCAN',
          `[COARSE] Angle=${currAngle}° | V=${vCurr.toFixed(3)}V | ADC=${reading.adcRawCode} | Next=${nextAngle}°`
        );
      } else {
        // Peak passed or boundary reached -> transition to FINE_INIT
        const fineStart = Math.max(minAngle, newBestA - coarseStep);
        const fineEnd = Math.min(maxAngle, newBestA + coarseStep);
        setPanelAngle(fineStart);
        setAlgoState({
          ...st,
          phase: 'FINE_INIT',
          prevVoltage: vCurr,
          bestCoarseAngle: newBestA,
          bestCoarseVoltage: newBestV,
          bestAngle: newBestA,
          bestVoltage: newBestV,
          fineStartAngle: fineStart,
          fineEndAngle: fineEnd,
          stepCount: nextStep,
          lastNote: `Coarse peak region identified around ${newBestA}° (${newBestV.toFixed(2)}V). Entering fine scan [${fineStart}°..${fineEnd}°] at ${fineStep}° steps.`,
        });
        addSerialLog(
          'SCAN',
          `[COARSE_DONE] Best=${newBestA}° (${newBestV.toFixed(3)}V). Fine window: ${fineStart}°→${fineEnd}°`
        );
      }
      return;
    }

    if (st.phase === 'FINE_INIT') {
      const reading = measureAt(currAngle);
      const vCurr = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'FINE_SCAN', st.prevVoltage, nextStep);

      const newBestV = vCurr > st.bestVoltage ? vCurr : st.bestVoltage;
      const newBestA = vCurr > st.bestVoltage ? currAngle : st.bestAngle;
      const nextAngle = Math.min(st.fineEndAngle, currAngle + fineStep);

      setPanelAngle(nextAngle);
      setAlgoState({
        ...st,
        phase: 'FINE_SCAN',
        prevVoltage: vCurr,
        bestAngle: newBestA,
        bestVoltage: newBestV,
        stepCount: nextStep,
        lastNote: `Fine scan started at ${currAngle}° (${vCurr.toFixed(3)}V). Advancing to ${nextAngle}°.`,
      });
      addSerialLog(
        'SCAN',
        `[FINE] Angle=${currAngle}° | V=${vCurr.toFixed(3)}V | Best=${newBestA}° (${newBestV.toFixed(3)}V)`
      );
      return;
    }

    if (st.phase === 'FINE_SCAN') {
      const reading = measureAt(currAngle);
      const vCurr = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'FINE_SCAN', st.prevVoltage, nextStep);

      const newBestV = vCurr > st.bestVoltage ? vCurr : st.bestVoltage;
      const newBestA = vCurr > st.bestVoltage ? currAngle : st.bestAngle;

      if (currAngle + fineStep <= st.fineEndAngle) {
        const nextAngle = currAngle + fineStep;
        setPanelAngle(nextAngle);
        setAlgoState({
          ...st,
          phase: 'FINE_SCAN',
          prevVoltage: vCurr,
          bestAngle: newBestA,
          bestVoltage: newBestV,
          stepCount: nextStep,
          lastNote: `Fine scan ${currAngle}° → V=${vCurr.toFixed(3)}V. Best so far: ${newBestA}° (${newBestV.toFixed(3)}V).`,
        });
        addSerialLog(
          'SCAN',
          `[FINE] Angle=${currAngle}° | V=${vCurr.toFixed(3)}V | Best=${newBestA}°`
        );
      } else {
        setPanelAngle(newBestA);
        setAlgoState({
          ...st,
          phase: 'LOCKING',
          prevVoltage: vCurr,
          bestAngle: newBestA,
          bestVoltage: newBestV,
          stepCount: nextStep,
          lastNote: `Fine scan complete. Returning servo to optimal angle ${newBestA}°.`,
        });
        addSerialLog(
          'SCAN',
          `[FINE_DONE] Returning to optimal angle ${newBestA}° (Vmax=${newBestV.toFixed(3)}V)`
        );
      }
      return;
    }

    if (st.phase === 'LOCKING') {
      const reading = measureAt(currAngle);
      const vFinal = reading.measuredVoltage;
      const nextStep = st.stepCount + 1;
      recordScan(currAngle, reading, 'LOCKED', st.prevVoltage, nextStep);

      setAlgoState({
        ...st,
        phase: 'LOCKED',
        prevVoltage: vFinal,
        bestAngle: currAngle,
        bestVoltage: vFinal,
        stepCount: nextStep,
        lastNote: `LOCKED at ${currAngle}° with maximum measured voltage ${vFinal.toFixed(3)}V (${(
          reading.powerW * 1000
        ).toFixed(1)} mW).`,
      });
      setIsTrackingRunning(false);
      addSerialLog(
        'LOCK',
        `[LOCKED] Optimal Angle=${currAngle}° | Vmax=${vFinal.toFixed(3)}V | Power=${(
          reading.powerW * 1000
        ).toFixed(1)}mW | Steps=${nextStep}`
      );
    }
  }, [addSerialLog]);

  // Automatic Tracking Interval
  useEffect(() => {
    if (!isTrackingRunning) return;
    const baseDelay =
      config.tracking.scanIntervalMs + config.tracking.stabilizationDelayMs;
    const effectiveDelay = config.ui.slowMotion ? baseDelay * 2.2 : baseDelay;
    const id = window.setInterval(() => {
      stepTracking();
    }, Math.max(120, effectiveDelay));
    return () => window.clearInterval(id);
  }, [
    isTrackingRunning,
    config.tracking.scanIntervalMs,
    config.tracking.stabilizationDelayMs,
    config.ui.slowMotion,
    stepTracking,
  ]);

  const startTracking = useCallback(() => {
    if (algoState.phase === 'IDLE' || algoState.phase === 'LOCKED') {
      stepTracking();
    }
    setIsTrackingRunning(true);
  }, [algoState.phase, stepTracking]);

  const pauseTracking = useCallback(() => {
    setIsTrackingRunning(false);
    addSerialLog('SYS', '[TRACK] Tracking paused by operator.');
  }, [addSerialLog]);

  const resetTracking = useCallback(() => {
    setIsTrackingRunning(false);
    setPanelAngle(config.servo.initialAngle);
    setAlgoState(INITIAL_ALGO_STATE);
    setScanHistory([]);
    addSerialLog(
      'SYS',
      `[RESET] Panel returned to ${config.servo.initialAngle}°. Scan history cleared.`
    );
  }, [config.servo.initialAngle, addSerialLog]);

  const resetConfig = useCallback(() => {
    setConfig(DEFAULT_CONFIG);
    setWires(DEFAULT_WIRES);
    addSerialLog('SYS', 'All component configurations reset to factory defaults.');
  }, [addSerialLog]);

  const resetCircuit = useCallback(() => {
    setWires(DEFAULT_WIRES);
    setNodePositions(DEFAULT_NODE_POSITIONS);
    setConfig((prev) => ({
      ...prev,
      esp32: { ...prev.esp32, pins: { ...DEFAULT_CONFIG.esp32.pins } },
      servo: {
        ...prev.servo,
        powerSource: 'EXTERNAL_5V',
        commonGnd: true,
      },
    }));
    addSerialLog('SYS', 'Circuit Lab wiring and pinout restored to default.');
  }, [addSerialLog]);

  // Experiment Runner — actually runs the deterministic model & updates live lab state
  const runExperiment = useCallback(
    (expId: string) => {
      setIsTrackingRunning(false);
      let title = '';
      let initialConditions = '';
      let targetSunAngle = sunAngle;
      let targetSunInt = sunIntensity;
      let targetPanelAngle = panelAngle;
      let tempConfig = {
        ...config,
        solarPanel: { ...config.solarPanel },
        voltageSensor: { ...config.voltageSensor },
        tracking: { ...config.tracking },
      };
      let expectedSummary = '';
      let conclusion = '';
      let runAutoSweepSim = false;

      switch (expId) {
        case 'exp_optimal': {
          title = '1. Panel at Optimal Orientation';
          targetSunAngle = 90;
          targetSunInt = 1.0;
          targetPanelAngle = 90;
          initialConditions = 'Sun=90°, Intensity=100%, Panel=90°, R_L=20Ω';
          expectedSummary = 'Peak irradiance (cos 0° = 1.0), maximum voltage (~5.5–6.0V).';
          break;
        }
        case 'exp_away': {
          title = '2. Panel Facing Away from Sunlight';
          targetSunAngle = 40;
          targetSunInt = 0.9;
          targetPanelAngle = 140;
          initialConditions = 'Sun=40°, Intensity=90%, Panel=140° (Δ=100°), R_L=20Ω';
          expectedSummary = 'Severe cosine attenuation; only diffuse ambient voltage remains.';
          break;
        }
        case 'exp_weak': {
          title = '3. Weak Sunlight (Low Irradiance)';
          targetSunAngle = 90;
          targetSunInt = 0.2;
          targetPanelAngle = 90;
          initialConditions = 'Sun=90°, Intensity=20%, Panel=90°, R_L=20Ω';
          expectedSummary = 'Higher internal resistance rInt lowers loaded terminal voltage significantly.';
          break;
        }
        case 'exp_strong': {
          title = '4. Strong Direct Sunlight';
          targetSunAngle = 75;
          targetSunInt = 1.0;
          targetPanelAngle = 75;
          initialConditions = 'Sun=75°, Intensity=100%, Panel=75°, R_L=20Ω';
          expectedSummary = 'Lowest rInt and highest loaded power output P=V²/R.';
          break;
        }
        case 'exp_changing_sun': {
          title = '5. Changing Sunlight Direction (Auto-Track)';
          targetSunAngle = 128;
          targetSunInt = 0.85;
          runAutoSweepSim = true;
          initialConditions = 'Sun moved to 128° (85%), Tracker starts from 90°';
          expectedSummary = 'Coarse-to-fine voltage sweep locates ~128° within ±2° without knowing sun angle.';
          break;
        }
        case 'exp_load_res': {
          title = '6. Load Resistance Comparison (R_L = 10Ω vs 50Ω)';
          targetSunAngle = 90;
          targetSunInt = 0.95;
          targetPanelAngle = 90;
          tempConfig.solarPanel.loadResistance = 10;
          initialConditions = 'Sun=90° (95%), R_L switched to 10Ω (heavier load)';
          expectedSummary = 'Lower R_L drops terminal V due to rInt, while increasing current I=V/R.';
          break;
        }
        case 'exp_step_size': {
          title = '7. Servo Step Size Precision Test (Fine=2°)';
          targetSunAngle = 54;
          targetSunInt = 0.9;
          tempConfig.tracking.coarseStep = 10;
          tempConfig.tracking.fineStep = 2;
          runAutoSweepSim = true;
          initialConditions = 'Sun=54° (90%), Coarse=10°, Fine=2°';
          expectedSummary = 'Coarse scan finds 50°/60° region; 2° fine scan resolves exact 54° peak.';
          break;
        }
        case 'exp_calibration': {
          title = '8. Voltage Sensor Calibration & Offset Test';
          targetSunAngle = 90;
          targetSunInt = 0.9;
          targetPanelAngle = 90;
          tempConfig.voltageSensor.calibrationOffset = 0.25;
          initialConditions = 'Sun=90° (90%), Calibration Offset=+0.25V applied';
          expectedSummary = 'Reconstructed ADC reading shifts by +0.25V vs true panel voltage.';
          break;
        }
        default:
          return;
      }

      // Apply scenario to live simulator state
      setConfig(tempConfig);
      setSunAngleRaw(targetSunAngle);
      setSunIntensityRaw(targetSunInt);
      setSunPreset('CUSTOM');

      let finalAngle = targetPanelAngle;
      if (runAutoSweepSim) {
        // Run complete deterministic voltage-based search (no cheating)
        let bestA = tempConfig.servo.initialAngle;
        let bestV = computeSolarPhysics(
          targetSunAngle,
          targetSunInt,
          bestA,
          tempConfig,
          wires
        ).measuredVoltage;
        const cStep = tempConfig.tracking.coarseStep;
        const fStep = tempConfig.tracking.fineStep;
        const probePlus = Math.min(tempConfig.servo.maxAngle, bestA + cStep);
        const vPlus = computeSolarPhysics(
          targetSunAngle,
          targetSunInt,
          probePlus,
          tempConfig,
          wires
        ).measuredVoltage;
        const dir = vPlus > bestV ? 1 : -1;
        let a = bestA + dir * cStep;
        while (a >= tempConfig.servo.minAngle && a <= tempConfig.servo.maxAngle) {
          const v = computeSolarPhysics(
            targetSunAngle,
            targetSunInt,
            a,
            tempConfig,
            wires
          ).measuredVoltage;
          if (v > bestV) {
            bestV = v;
            bestA = a;
            a += dir * cStep;
          } else {
            break;
          }
        }
        const fStart = Math.max(tempConfig.servo.minAngle, bestA - cStep);
        const fEnd = Math.min(tempConfig.servo.maxAngle, bestA + cStep);
        for (let fa = fStart; fa <= fEnd; fa += fStep) {
          const v = computeSolarPhysics(
            targetSunAngle,
            targetSunInt,
            fa,
            tempConfig,
            wires
          ).measuredVoltage;
          if (v > bestV) {
            bestV = v;
            bestA = fa;
          }
        }
        finalAngle = bestA;
      }

      setPanelAngle(finalAngle);
      const res = computeSolarPhysics(
        targetSunAngle,
        targetSunInt,
        finalAngle,
        tempConfig,
        wires
      );
      const powerMw = Number((res.powerW * 1000).toFixed(1));

      // Generate engineering conclusion based on actual computed values
      if (expId === 'exp_optimal') {
        conclusion = `Measured ${res.measuredVoltage.toFixed(2)}V (${powerMw} mW) at 0° incidence error. Confirms maximum voltage generation when panel normal aligns with sunlight.`;
      } else if (expId === 'exp_away') {
        conclusion = `Measured only ${res.measuredVoltage.toFixed(2)}V (${powerMw} mW) at 100° misalignment—a dramatic drop demonstrating cosine irradiance loss.`;
      } else if (expId === 'exp_weak') {
        conclusion = `At 20% irradiance, internal resistance rose to ${res.rInt.toFixed(1)}Ω, limiting loaded voltage to ${res.measuredVoltage.toFixed(2)}V (${powerMw} mW).`;
      } else if (expId === 'exp_strong') {
        conclusion = `Direct 100% sunlight lowered rInt to ${res.rInt.toFixed(1)}Ω, yielding ${res.measuredVoltage.toFixed(2)}V and ${powerMw} mW across ${tempConfig.solarPanel.loadResistance}Ω.`;
      } else if (expId === 'exp_changing_sun') {
        const err = Math.abs(finalAngle - targetSunAngle);
        conclusion = `Voltage-based search locked onto ${finalAngle}° (error ±${err}°) with Vmax=${res.measuredVoltage.toFixed(2)}V without using any LDR or sun-angle sensor.`;
      } else if (expId === 'exp_load_res') {
        const ref50 = computeSolarPhysics(
          targetSunAngle,
          targetSunInt,
          finalAngle,
          {
            ...tempConfig,
            solarPanel: { ...tempConfig.solarPanel, loadResistance: 50 },
          },
          wires
        );
        conclusion = `At 10Ω: V=${res.measuredVoltage.toFixed(2)}V, P=${powerMw}mW. Compare vs 50Ω: V=${ref50.measuredVoltage.toFixed(2)}V, P=${(
          ref50.powerW * 1000
        ).toFixed(1)}mW. Demonstrates V vs P=V²/R trade-off.`;
      } else if (expId === 'exp_step_size') {
        const err = Math.abs(finalAngle - targetSunAngle);
        conclusion = `Fine 2° scan resolved peak at ${finalAngle}° (target 54°, error ${err}°), confirming fine sweep eliminates coarse 10° quantization error.`;
      } else if (expId === 'exp_calibration') {
        conclusion = `True panel V=${res.vPanelTrue.toFixed(2)}V vs ESP32 reconstructed V=${res.measuredVoltage.toFixed(2)}V (+${(
          res.measuredVoltage - res.vPanelTrue
        ).toFixed(2)}V offset error). Zeroing offset restores accuracy.`;
      }

      const record: ExperimentRecord = {
        id: `${expId}_${Date.now()}`,
        expId,
        title,
        timestamp: formatTimeMs(),
        initialConditions,
        measuredVoltage: Number(res.measuredVoltage.toFixed(3)),
        measuredAngle: finalAngle,
        calculatedPowerMw: powerMw,
        expectedSummary,
        conclusion,
        passed: res.circuitClosed,
      };

      setExperiments((prev) => [record, ...prev.slice(0, 29)]);
      addSerialLog(
        'SYS',
        `[EXP] Executed "${title}" → Angle=${finalAngle}° | V=${res.measuredVoltage.toFixed(2)}V | P=${powerMw}mW`
      );
    },
    [config, sunAngle, sunIntensity, panelAngle, wires, addSerialLog]
  );

  const clearExperiments = useCallback(() => {
    setExperiments([]);
  }, []);

  const value: SunseekerContextValue = {
    activeSection,
    setActiveSection,
    config,
    setConfig,
    resetConfig,
    wires,
    setWires,
    nodePositions,
    setNodePositions,
    resetCircuit,
    sunAngle,
    setSunAngle,
    sunIntensity,
    setSunIntensity,
    sunPreset,
    applySunPreset,
    sunAutoSweep,
    setSunAutoSweep,
    panelAngle,
    setPanelAngleManual,
    physics,
    drcIssues,
    algoState,
    isTrackingRunning,
    startTracking,
    pauseTracking,
    stepTracking,
    resetTracking,
    scanHistory,
    timeSeries,
    serialLogs,
    clearSerialLogs,
    addSerialLog,
    experiments,
    runExperiment,
    clearExperiments,
  };

  return (
    <SunseekerContext.Provider value={value}>
      {children}
    </SunseekerContext.Provider>
  );
};

// ============================================================================
// 4. SHARED UI PRIMITIVES
// ============================================================================

const PanelCard: React.FC<{
  title?: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, rightSlot, children, className = '' }) => (
  <div
    className={`bg-[#12161c] border border-[#242b38] rounded-md overflow-hidden ${className}`}
  >
    {(title || rightSlot) && (
      <div className="px-4 py-2.5 border-b border-[#242b38] bg-[#151a22] flex items-center justify-between gap-2">
        <div>
          {title && (
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#e6edf3]">
              {title}
            </h3>
          )}
          {subtitle && (
            <p className="text-[11px] text-[#8b949e] mt-0.5">{subtitle}</p>
          )}
        </div>
        {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
      </div>
    )}
    <div className="p-4">{children}</div>
  </div>
);

const KpiTile: React.FC<{
  label: string;
  value: string;
  sub?: string;
  accent?: 'amber' | 'green' | 'blue' | 'red' | 'slate';
}> = ({ label, value, sub, accent = 'slate' }) => {
  const accentColors = {
    amber: 'text-[#fbbf24]',
    green: 'text-[#10b981]',
    blue: 'text-[#3b82f6]',
    red: 'text-[#ef4444]',
    slate: 'text-[#e6edf3]',
  };
  return (
    <div className="bg-[#12161c] border border-[#242b38] rounded-md p-3.5 flex flex-col justify-between">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8b949e]">
        {label}
      </span>
      <span className={`font-mono text-xl font-semibold mt-1 ${accentColors[accent]}`}>
        {value}
      </span>
      {sub && <span className="text-[11px] text-[#8b949e] mt-1 font-mono">{sub}</span>}
    </div>
  );
};

// ============================================================================
// 5. SECTION 1: OVERVIEW
// ============================================================================

const OverviewView: React.FC = () => {
  const {
    config,
    panelAngle,
    physics,
    algoState,
    isTrackingRunning,
    drcIssues,
    setActiveSection,
    startTracking,
  } = useSunseeker();

  const criticalCount = drcIssues.filter((i) => i.severity === 'CRITICAL').length;

  const flowNodes = [
    { id: 'sun', label: 'SUNLIGHT', sub: 'Irradiance', color: '#fbbf24' },
    { id: 'panel', label: 'SOLAR PANEL', sub: '6V PV Cell', color: '#f59e0b' },
    { id: 'sensor', label: 'VOLTAGE SENSOR', sub: '5:1 Divider', color: '#eab308' },
    { id: 'esp32', label: 'ESP32 ADC', sub: `GPIO${config.esp32.pins.voltageSensor}`, color: '#3b82f6' },
    { id: 'servo', label: 'SERVO MOTOR', sub: `${config.servo.model} PWM`, color: '#f97316' },
    { id: 'adjust', label: 'PANEL ADJUST', sub: `${panelAngle.toFixed(0)}° Axis`, color: '#10b981' },
  ];

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-[#12161c] border border-[#242b38] rounded-md p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-[#f59e0b]/15 text-[#fbbf24] border border-[#f59e0b]/30 rounded">
              VIRTUAL ENGINEERING LAB
            </span>
            <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-[#10b981]/15 text-[#10b981] border border-[#10b981]/30 rounded">
              NO LDR · VOLTAGE FEEDBACK
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#e6edf3]">
            SUNSEEKER — Intelligent Voltage-Based Solar Tracking System
          </h1>
          <p className="text-sm text-[#fbbf24] font-medium">
            Harnessing the Sun. Optimizing Every Angle.
          </p>
          <p className="text-xs text-[#8b949e] max-w-3xl leading-relaxed pt-1">
            Unlike conventional solar trackers that rely on external LDRs or photodiodes
            (which suffer from sensor drift, shading mismatch, and extra wiring), SUNSEEKER
            treats the 6V solar panel itself as the primary sensor. An ESP32 samples the
            panel&apos;s loaded terminal voltage via a DC 0–25V voltage divider and executes
            a coarse-to-fine hill-climbing search to lock onto the maximum voltage orientation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => {
              setActiveSection('simulator');
              startTracking();
            }}
            className="px-3.5 py-2 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#0b0d10] font-semibold text-xs rounded flex items-center gap-2 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Launch Live Simulation
          </button>
          <button
            onClick={() => setActiveSection('circuit')}
            className="px-3.5 py-2 bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] font-medium text-xs rounded flex items-center gap-2 transition-colors"
          >
            <CircuitBoard className="w-3.5 h-3.5 text-[#3b82f6]" />
            Inspect Circuit Lab
          </button>
        </div>
      </div>

      {/* Live Telemetry KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiTile
          label="Panel Angle"
          value={`${panelAngle.toFixed(1)}°`}
          sub={`Range ${config.servo.minAngle}°–${config.servo.maxAngle}°`}
          accent="slate"
        />
        <KpiTile
          label="Panel Voltage"
          value={`${physics.measuredVoltage.toFixed(2)} V`}
          sub={`ADC: ${physics.adcRawCode}/${physics.adcMaxCode}`}
          accent="amber"
        />
        <KpiTile
          label="Load Power (V²/R)"
          value={`${(physics.powerW * 1000).toFixed(0)} mW`}
          sub={`R_L = ${config.solarPanel.loadResistance} Ω`}
          accent="green"
        />
        <KpiTile
          label="Max Voltage Recorded"
          value={`${algoState.bestVoltage.toFixed(2)} V`}
          sub={`Optimal: ${algoState.bestAngle}°`}
          accent="amber"
        />
        <KpiTile
          label="Servo Status"
          value={isTrackingRunning ? 'ACTUATING' : 'HOLDING'}
          sub={`${config.servo.model} · GPIO${config.esp32.pins.servoSignal}`}
          accent={isTrackingRunning ? 'blue' : 'slate'}
        />
        <KpiTile
          label="Tracking Mode"
          value={algoState.phase}
          sub={criticalCount > 0 ? `${criticalCount} DRC Critical` : 'DRC Nominal'}
          accent={
            criticalCount > 0
              ? 'red'
              : algoState.phase === 'LOCKED'
              ? 'green'
              : 'blue'
          }
        />
      </div>

      {/* System Flow Diagram */}
      <PanelCard
        title="Closed-Loop Voltage Feedback Architecture"
        subtitle="Real-time signal path — zero external optical direction sensors"
      >
        <div className="w-full overflow-x-auto pb-2">
          <svg
            viewBox="0 0 960 120"
            className="w-full min-w-[680px] h-auto"
            role="img"
            aria-label="System Architecture Flow Diagram"
          >
            <defs>
              <marker
                id="flowArrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
              </marker>
            </defs>
            {flowNodes.map((node, idx) => {
              const x = 15 + idx * 158;
              const y = 26;
              return (
                <g key={node.id}>
                  <rect
                    x={x}
                    y={y}
                    width={132}
                    height={64}
                    rx={4}
                    fill="#181d26"
                    stroke={node.color}
                    strokeWidth={1.25}
                  />
                  <circle
                    cx={x + 14}
                    cy={y + 16}
                    r={3.5}
                    fill={node.color}
                    opacity={isTrackingRunning ? 1 : 0.6}
                  />
                  <text
                    x={x + 24}
                    y={y + 20}
                    fill="#e6edf3"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {node.label}
                  </text>
                  <text
                    x={x + 14}
                    y={y + 44}
                    fill="#8b949e"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {node.sub}
                  </text>
                  {idx < flowNodes.length - 1 && (
                    <line
                      x1={x + 132}
                      y1={y + 32}
                      x2={x + 154}
                      y2={y + 32}
                      stroke="#f59e0b"
                      strokeWidth={1.5}
                      strokeDasharray={isTrackingRunning ? '4 3' : undefined}
                      markerEnd="url(#flowArrow)"
                    />
                  )}
                </g>
              );
            })}
            {/* Feedback loop line from Panel Adjust back to Solar Panel */}
            <path
              d="M 870 90 L 870 110 L 238 110 L 238 92"
              fill="none"
              stroke="#10b981"
              strokeWidth={1.2}
              strokeDasharray="4 4"
            />
            <text
              x="554"
              y="106"
              textAnchor="middle"
              fill="#10b981"
              fontSize="9.5"
              fontFamily="monospace"
            >
              CLOSED-LOOP MECHANICAL ORIENTATION FEEDBACK (ΔV / Δθ)
            </text>
          </svg>
        </div>
      </PanelCard>

      {/* Hardware Configuration & Operating Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PanelCard
          title="Default Hardware Configuration"
          subtitle="Synchronized with Component Configuration & Circuit Lab"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[10px] uppercase text-[#8b949e] border-b border-[#242b38]">
                <tr>
                  <th className="py-2 pr-3">Subsystem</th>
                  <th className="py-2 pr-3">Hardware</th>
                  <th className="py-2">ESP32 Pin / Rail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242b38]/60 font-mono text-[11px]">
                <tr>
                  <td className="py-2 pr-3 text-[#8b949e] font-sans">Controller</td>
                  <td className="py-2 pr-3 text-[#e6edf3]">{config.esp32.boardType}</td>
                  <td className="py-2 text-[#3b82f6]">3.3V Logic</td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-[#8b949e] font-sans">Voltage Sensor</td>
                  <td className="py-2 pr-3 text-[#e6edf3]">
                    DC 0–{config.voltageSensor.maxInputVoltage}V ({config.voltageSensor.dividerRatio}:1)
                  </td>
                  <td className="py-2 text-[#fbbf24]">GPIO{config.esp32.pins.voltageSensor} (ADC)</td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-[#8b949e] font-sans">Actuator</td>
                  <td className="py-2 pr-3 text-[#e6edf3]">{config.servo.model} Servo</td>
                  <td className="py-2 text-[#f97316]">
                    GPIO{config.esp32.pins.servoSignal} ·{' '}
                    {config.servo.powerSource === 'EXTERNAL_5V' ? 'Ext 5V' : 'ESP 3.3V (!)'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-[#8b949e] font-sans">Display</td>
                  <td className="py-2 pr-3 text-[#e6edf3]">SSD1306 0.96&quot; OLED</td>
                  <td className="py-2 text-[#3b82f6]">
                    SDA:{config.esp32.pins.oledSda} / SCL:{config.esp32.pins.oledScl} (3.3V)
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-[#8b949e] font-sans">PV Generator</td>
                  <td className="py-2 pr-3 text-[#e6edf3]">
                    {config.solarPanel.ratedVoltage}V Panel (Voc {config.solarPanel.voc}V)
                  </td>
                  <td className="py-2 text-[#10b981]">
                    Load R_L = {config.solarPanel.loadResistance}Ω
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </PanelCard>

        <PanelCard
          title="Why Voltage-Based Feedback?"
          subtitle="Core engineering distinction for exhibition demonstration"
        >
          <div className="space-y-3 text-xs text-[#8b949e] leading-relaxed">
            <div className="p-3 bg-[#181d26] border border-[#242b38] rounded">
              <div className="text-[#e6edf3] font-semibold mb-1">
                1. Zero External Optical Sensors (No LDRs / Photodiodes)
              </div>
              Dual-LDR trackers require matched photoresistors, physical divider baffles,
              and frequent recalibration as LDR sensitivity degrades under UV exposure.
              SUNSEEKER directly measures the electrical output of the solar panel itself.
            </div>
            <div className="p-3 bg-[#181d26] border border-[#242b38] rounded">
              <div className="text-[#e6edf3] font-semibold mb-1">
                2. Direct Output Optimization Under Fixed Load
              </div>
              With a constant resistive load <span className="font-mono text-[#e6edf3]">R_L</span>,
              delivered electrical power follows{' '}
              <span className="font-mono text-[#fbbf24]">P = V² / R_L</span>. Maximizing
              measured terminal voltage directly maximizes delivered load power at that fixed load.
            </div>
            <div className="p-3 bg-[#181d26] border border-[#242b38] rounded">
              <div className="text-[#e6edf3] font-semibold mb-1">
                3. Two-Stage Coarse-to-Fine Algorithm
              </div>
              The ESP32 starts at 90°, probes +{config.tracking.coarseStep}°, sweeps coarsely
              to bracket the peak, then executes a {config.tracking.fineStep}° fine scan before
              locking onto the true voltage maximum.
            </div>
          </div>
        </PanelCard>
      </div>
    </div>
  );
};

// ============================================================================
// 6. SECTION 2: VIRTUAL SIMULATOR (CENTREPIECE)
// ============================================================================

const VirtualSimulatorView: React.FC = () => {
  const {
    config,
    setConfig,
    sunAngle,
    setSunAngle,
    sunIntensity,
    setSunIntensity,
    sunPreset,
    applySunPreset,
    sunAutoSweep,
    setSunAutoSweep,
    panelAngle,
    setPanelAngleManual,
    physics,
    algoState,
    isTrackingRunning,
    startTracking,
    pauseTracking,
    stepTracking,
    resetTracking,
    scanHistory,
    timeSeries,
  } = useSunseeker();

  const [graphMode, setGraphMode] = useState<'TIME' | 'ANGLE'>('TIME');

  // Geometry for SVG rig (center of rotation at cx=320, cy=255)
  const cx = 320;
  const cy = 255;
  const sunArcR = 195;
  // Angle convention: 90° is straight up (12 o'clock). 20° is left-east, 160° is right-west.
  const sunRad = ((180 - sunAngle) * Math.PI) / 180;
  const sunX = cx + sunArcR * Math.cos(sunRad);
  const sunY = cy - sunArcR * Math.sin(sunRad);

  // Panel tilt: when panelAngle=90°, panel is horizontal (0° tilt).
  // Panel normal points toward panelAngle: normalAngleRad = (180 - panelAngle) * PI/180
  // So SVG rotation of a horizontal panel centered at (cx, cy-28) is (panelAngle - 90) degrees!
  const panelRotationDeg = panelAngle - 90;

  return (
    <div className="space-y-4">
      {/* Main Interactive Engineering Rig + Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* SVG Interactive Virtual Rig */}
        <div className="xl:col-span-8">
          <PanelCard
            title="Virtual Solar Tracking Testbench"
            subtitle="Single-axis 20°–160° horizontal tracking rig · Deterministic cosine-irradiance educational model"
            rightSlot={
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <span className="px-2 py-0.5 rounded bg-[#181d26] border border-[#242b38] text-[#fbbf24]">
                  SUN {sunAngle.toFixed(0)}° ({Math.round(sunIntensity * 100)}%)
                </span>
                <span className="px-2 py-0.5 rounded bg-[#181d26] border border-[#242b38] text-[#10b981]">
                  PANEL {panelAngle.toFixed(1)}°
                </span>
              </div>
            }
          >
            <div className="relative w-full bg-[#0b0d10] border border-[#242b38] rounded overflow-hidden">
              <svg
                viewBox="0 0 640 370"
                className="w-full h-auto block select-none"
                role="img"
                aria-label="Interactive Solar Tracker Rig"
              >
                <defs>
                  <pattern
                    id="simGrid"
                    width="20"
                    height="20"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M 20 0 L 0 0 0 20"
                      fill="none"
                      stroke="#1b2230"
                      strokeWidth="0.7"
                    />
                  </pattern>
                  <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
                    <stop
                      offset="0%"
                      stopColor="#fbbf24"
                      stopOpacity={0.55 * sunIntensity}
                    />
                    <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
                  </radialGradient>
                </defs>

                {config.ui.showGrid && (
                  <rect width="640" height="370" fill="url(#simGrid)" />
                )}

                {/* Sky Arc Path (20° to 160°) */}
                <path
                  d={`M ${cx + sunArcR * Math.cos((160 * Math.PI) / 180)} ${
                    cy - sunArcR * Math.sin((160 * Math.PI) / 180)
                  } A ${sunArcR} ${sunArcR} 0 0 1 ${
                    cx + sunArcR * Math.cos((20 * Math.PI) / 180)
                  } ${cy - sunArcR * Math.sin((20 * Math.PI) / 180)}`}
                  fill="none"
                  stroke="#2a3344"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />

                {/* Protractor Degree Arc around Panel */}
                <path
                  d={`M ${cx - 105} ${cy} A 105 105 0 0 1 ${cx + 105} ${cy}`}
                  fill="none"
                  stroke="#323d52"
                  strokeWidth="1"
                />
                {[20, 45, 70, 90, 110, 135, 160].map((deg) => {
                  const rad = ((180 - deg) * Math.PI) / 180;
                  const x1 = cx + 98 * Math.cos(rad);
                  const y1 = cy - 98 * Math.sin(rad);
                  const x2 = cx + 108 * Math.cos(rad);
                  const y2 = cy - 108 * Math.sin(rad);
                  const tx = cx + 120 * Math.cos(rad);
                  const ty = cy - 120 * Math.sin(rad);
                  return (
                    <g key={deg}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#4b5870"
                        strokeWidth="1"
                      />
                      <text
                        x={tx}
                        y={ty + 3}
                        textAnchor="middle"
                        fill="#6e7b8e"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {deg}°
                      </text>
                    </g>
                  );
                })}

                {/* Incoming Sunlight Rays */}
                {[-26, 0, 26].map((offset, idx) => {
                  const perpRad = sunRad + Math.PI / 2;
                  const ox = offset * Math.cos(perpRad);
                  const oy = -offset * Math.sin(perpRad);
                  return (
                    <line
                      key={idx}
                      x1={sunX + ox * 0.55}
                      y1={sunY + oy * 0.55}
                      x2={cx + ox}
                      y2={cy - 22 + oy}
                      stroke="#fbbf24"
                      strokeWidth={idx === 1 ? 1.8 : 1}
                      strokeOpacity={0.18 + 0.55 * sunIntensity}
                      strokeDasharray="6 5"
                    />
                  );
                })}

                {/* Sun Body */}
                <circle cx={sunX} cy={sunY} r={34} fill="url(#sunGlow)" />
                <circle
                  cx={sunX}
                  cy={sunY}
                  r={13}
                  fill="#fbbf24"
                  stroke="#fef3c7"
                  strokeWidth="1.5"
                />
                <text
                  x={sunX}
                  y={sunY - 20}
                  textAnchor="middle"
                  fill="#fbbf24"
                  fontSize="9.5"
                  fontFamily="monospace"
                  fontWeight="600"
                >
                  SUN {sunAngle.toFixed(0)}°
                </text>

                {/* Base Platform / Testbench Ground */}
                <rect
                  x="20"
                  y="300"
                  width="600"
                  height="52"
                  rx="3"
                  fill="#12161c"
                  stroke="#242b38"
                />

                {/* Servo Motor Beneath Rotating Platform */}
                <g transform={`translate(${cx - 24}, 256)`}>
                  <rect
                    x="0"
                    y="6"
                    width="48"
                    height="38"
                    rx="2"
                    fill={config.servo.model === 'SG90' ? '#1d4ed8' : '#1f2937'}
                    stroke="#60a5fa"
                    strokeWidth="1"
                  />
                  <rect
                    x="-7"
                    y="14"
                    width="62"
                    height="6"
                    rx="1"
                    fill={config.servo.model === 'SG90' ? '#2563eb' : '#374151'}
                  />
                  <text
                    x="24"
                    y="33"
                    textAnchor="middle"
                    fill="#e6edf3"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {config.servo.model}
                  </text>
                  {/* Servo Shaft */}
                  <rect x="21" y="-12" width="6" height="18" fill="#cbd5e1" />
                </g>

                {/* Rotating Horizontal Platform + 6V Miniature Solar Panel */}
                <g
                  transform={`translate(${cx}, ${cy - 14}) rotate(${panelRotationDeg})`}
                  style={{ transition: 'transform 160ms ease-out' }}
                >
                  {/* Panel Normal Vector Arrow */}
                  <line
                    x1="0"
                    y1="-14"
                    x2="0"
                    y2="-52"
                    stroke="#10b981"
                    strokeWidth="1.4"
                    strokeDasharray="3 2"
                  />
                  <polygon points="0,-58 -4,-50 4,-50" fill="#10b981" />
                  <text
                    x="6"
                    y="-44"
                    fill="#10b981"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {panelAngle.toFixed(0)}°
                  </text>

                  {/* Bracket */}
                  <rect x="-14" y="-4" width="28" height="8" rx="1" fill="#475569" />
                  {/* Solar Panel Frame */}
                  <rect
                    x="-78"
                    y="-14"
                    width="156"
                    height="12"
                    rx="2"
                    fill="#0f172a"
                    stroke="#94a3b8"
                    strokeWidth="1.5"
                  />
                  {/* Photovoltaic Cell Grid */}
                  {[-68, -45, -22, 1, 24, 47].map((cellX) => (
                    <rect
                      key={cellX}
                      x={cellX}
                      y="-12"
                      width="20"
                      height="8"
                      fill="#1e3a8a"
                      stroke="#38bdf8"
                      strokeWidth="0.6"
                      opacity={0.55 + 0.45 * physics.irradiance}
                    />
                  ))}
                </g>

                {/* Bench Electronics: Voltage Sensor (Left), ESP32 (Center-Left), Mini OLED (Right) */}
                {/* Voltage Sensor Module */}
                <g transform="translate(36, 308)">
                  <rect
                    x="0"
                    y="0"
                    width="124"
                    height="36"
                    rx="3"
                    fill="#181d26"
                    stroke="#eab308"
                    strokeWidth="1"
                  />
                  <text x="8" y="14" fill="#fbbf24" fontSize="8.5" fontFamily="monospace" fontWeight="700">
                    0–25V SENSOR (5:1)
                  </text>
                  <text x="8" y="28" fill="#e6edf3" fontSize="9.5" fontFamily="monospace">
                    ADC: {physics.vAdcPinClamped.toFixed(2)}V
                  </text>
                </g>

                {/* ESP32 Controller */}
                <g transform="translate(174, 308)">
                  <rect
                    x="0"
                    y="0"
                    width="126"
                    height="36"
                    rx="3"
                    fill="#181d26"
                    stroke="#3b82f6"
                    strokeWidth="1"
                  />
                  <text x="8" y="14" fill="#60a5fa" fontSize="8.5" fontFamily="monospace" fontWeight="700">
                    ESP32 DevKit V1
                  </text>
                  <text x="8" y="28" fill="#94a3b8" fontSize="8.5" fontFamily="monospace">
                    A:{config.esp32.pins.voltageSensor} S:{config.esp32.pins.servoSignal} I2C:{config.esp32.pins.oledSda}/{config.esp32.pins.oledScl}
                  </text>
                </g>

                {/* Miniature Live SSD1306 OLED */}
                <g transform="translate(454, 306)">
                  <rect
                    x="0"
                    y="0"
                    width="152"
                    height="40"
                    rx="3"
                    fill="#05080d"
                    stroke="#38bdf8"
                    strokeWidth="1.2"
                  />
                  <text x="8" y="13" fill="#38bdf8" fontSize="8.5" fontFamily="monospace" fontWeight="700">
                    V:{physics.measuredVoltage.toFixed(2)}V  ANG:{panelAngle.toFixed(0)}°
                  </text>
                  <text x="8" y="25" fill="#e0f2fe" fontSize="8" fontFamily="monospace">
                    MAX:{algoState.bestVoltage.toFixed(2)}V @{algoState.bestAngle}°
                  </text>
                  <text x="8" y="35" fill="#10b981" fontSize="7.5" fontFamily="monospace">
                    STATE: {algoState.phase}
                  </text>
                </g>
              </svg>
            </div>

            {/* Algorithm Status Banner */}
            <div className="mt-3 px-3 py-2 bg-[#181d26] border border-[#242b38] rounded flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    algoState.phase === 'LOCKED'
                      ? 'bg-[#10b981]'
                      : isTrackingRunning
                      ? 'bg-[#fbbf24] animate-pulse'
                      : 'bg-[#8b949e]'
                  }`}
                />
                <span className="font-mono text-[#e6edf3]">{algoState.lastNote}</span>
              </div>
              <span className="font-mono text-[11px] text-[#8b949e]">
                Δθ = {Math.abs(panelAngle - sunAngle).toFixed(1)}° · P ={' '}
                {(physics.powerW * 1000).toFixed(1)} mW
              </span>
            </div>
          </PanelCard>
        </div>

        {/* Control Deck */}
        <div className="xl:col-span-4 space-y-4">
          {/* Sun Controls */}
          <PanelCard
            title="Sunlight Simulation Controls"
            rightSlot={
              <button
                onClick={() => setSunAutoSweep((v) => !v)}
                className={`px-2 py-1 text-[10px] font-mono rounded border flex items-center gap-1 transition-colors ${
                  sunAutoSweep
                    ? 'bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50'
                    : 'bg-[#181d26] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
                }`}
              >
                {sunAutoSweep ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {sunAutoSweep ? 'Stop Arc' : 'Time Sweep'}
              </button>
            }
          >
            <div className="space-y-3.5">
              {/* Presets */}
              <div className="grid grid-cols-4 gap-1.5">
                {(['MORNING', 'NOON', 'EVENING', 'CUSTOM'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => applySunPreset(p)}
                    className={`py-1.5 text-[10px] font-mono rounded border transition-colors ${
                      sunPreset === p
                        ? 'bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50'
                        : 'bg-[#181d26] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              {/* Sun Angle Slider */}
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8b949e]">Sun Angle (East → West)</span>
                  <span className="font-mono text-[#fbbf24]">{sunAngle.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={160}
                  step={1}
                  value={sunAngle}
                  onChange={(e) => setSunAngle(Number(e.target.value))}
                  className="w-full accent-[#f59e0b]"
                />
              </div>

              {/* Light Intensity Slider */}
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8b949e]">Light Intensity (Irradiance)</span>
                  <span className="font-mono text-[#fbbf24]">
                    {Math.round(sunIntensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  value={Math.round(sunIntensity * 100)}
                  onChange={(e) => setSunIntensity(Number(e.target.value) / 100)}
                  className="w-full accent-[#f59e0b]"
                />
              </div>
            </div>
          </PanelCard>

          {/* Panel & Tracking Algorithm Controls */}
          <PanelCard title="Solar Panel & Tracking Controls">
            <div className="space-y-3.5">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8b949e]">Manual Servo Angle</span>
                  <span className="font-mono text-[#10b981]">{panelAngle.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={config.servo.minAngle}
                  max={config.servo.maxAngle}
                  step={1}
                  value={panelAngle}
                  onChange={(e) => setPanelAngleManual(Number(e.target.value))}
                  className="w-full accent-[#10b981]"
                />
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-2">
                {!isTrackingRunning ? (
                  <button
                    onClick={startTracking}
                    className="py-2 px-3 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#0b0d10] font-semibold text-xs rounded flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Start Auto-Track
                  </button>
                ) : (
                  <button
                    onClick={pauseTracking}
                    className="py-2 px-3 bg-[#ef4444]/20 hover:bg-[#ef4444]/30 text-[#ef4444] border border-[#ef4444]/40 font-semibold text-xs rounded flex items-center justify-center gap-1.5"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause Tracking
                  </button>
                )}

                <button
                  onClick={stepTracking}
                  className="py-2 px-3 bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] text-xs font-medium rounded flex items-center justify-center gap-1.5"
                >
                  <StepForward className="w-3.5 h-3.5 text-[#3b82f6]" />
                  Single Step
                </button>

                <button
                  onClick={resetTracking}
                  className="py-2 px-3 bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] text-xs font-medium rounded flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#8b949e]" />
                  Reset ({config.servo.initialAngle}°)
                </button>

                <button
                  onClick={() =>
                    setConfig((prev) => ({
                      ...prev,
                      ui: { ...prev.ui, slowMotion: !prev.ui.slowMotion },
                    }))
                  }
                  className={`py-2 px-3 text-xs font-medium rounded border flex items-center justify-center gap-1.5 ${
                    config.ui.slowMotion
                      ? 'bg-[#3b82f6]/20 text-[#60a5fa] border-[#3b82f6]/50'
                      : 'bg-[#181d26] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  Slow-Mo: {config.ui.slowMotion ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Instant Readout Strip */}
              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#242b38] font-mono text-center">
                <div className="bg-[#0b0d10] p-2 rounded border border-[#242b38]">
                  <div className="text-[9px] text-[#8b949e]">VOLTAGE</div>
                  <div className="text-sm text-[#fbbf24] font-semibold">
                    {physics.measuredVoltage.toFixed(2)}V
                  </div>
                </div>
                <div className="bg-[#0b0d10] p-2 rounded border border-[#242b38]">
                  <div className="text-[9px] text-[#8b949e]">CURRENT</div>
                  <div className="text-sm text-[#e6edf3] font-semibold">
                    {(physics.currentA * 1000).toFixed(0)}mA
                  </div>
                </div>
                <div className="bg-[#0b0d10] p-2 rounded border border-[#242b38]">
                  <div className="text-[9px] text-[#8b949e]">POWER</div>
                  <div className="text-sm text-[#10b981] font-semibold">
                    {(physics.powerW * 1000).toFixed(0)}mW
                  </div>
                </div>
              </div>
            </div>
          </PanelCard>
        </div>
      </div>

      {/* Bottom Row: Live Voltage Graph + Algorithm Measurement Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <PanelCard
            title="Live Voltage Telemetry"
            subtitle="Deterministic panel response under fixed resistive load"
            rightSlot={
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setGraphMode('TIME')}
                  className={`px-2 py-1 text-[10px] font-mono rounded ${
                    graphMode === 'TIME'
                      ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                      : 'text-[#8b949e] hover:text-[#e6edf3]'
                  }`}
                >
                  V vs Time
                </button>
                <button
                  onClick={() => setGraphMode('ANGLE')}
                  className={`px-2 py-1 text-[10px] font-mono rounded ${
                    graphMode === 'ANGLE'
                      ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                      : 'text-[#8b949e] hover:text-[#e6edf3]'
                  }`}
                >
                  Scan V vs Angle
                </button>
              </div>
            }
          >
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {graphMode === 'TIME' ? (
                  <AreaChart data={timeSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1f2735" />
                    <XAxis dataKey="t" stroke="#6e7b8e" fontSize={10} />
                    <YAxis
                      domain={[0, Math.ceil(config.solarPanel.voc)]}
                      stroke="#6e7b8e"
                      fontSize={10}
                      unit="V"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#12161c',
                        borderColor: '#242b38',
                        fontSize: '11px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="voltage"
                      stroke="#f59e0b"
                      fill="#f59e0b"
                      fillOpacity={0.14}
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                ) : (
                  <LineChart
                    data={[...scanHistory].sort((a, b) => a.angle - b.angle)}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1f2735" />
                    <XAxis
                      dataKey="angle"
                      type="number"
                      domain={[config.servo.minAngle, config.servo.maxAngle]}
                      stroke="#6e7b8e"
                      fontSize={10}
                      unit="°"
                    />
                    <YAxis
                      domain={[0, Math.ceil(config.solarPanel.voc)]}
                      stroke="#6e7b8e"
                      fontSize={10}
                      unit="V"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#12161c',
                        borderColor: '#242b38',
                        fontSize: '11px',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="voltage"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#fbbf24' }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                )}
              </ResponsiveContainer>
            </div>
          </PanelCard>
        </div>

        <div className="lg:col-span-5">
          <PanelCard
            title="Algorithm Measurement Log"
            subtitle={`${scanHistory.length} samples recorded in current sweep`}
          >
            <div className="h-56 overflow-y-auto font-mono text-[11px]">
              {scanHistory.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[#8b949e] text-xs font-sans">
                  Click &quot;Start Auto-Track&quot; or &quot;Single Step&quot; to log measurements.
                </div>
              ) : (
                <table className="w-full text-left">
                  <thead className="text-[10px] text-[#8b949e] border-b border-[#242b38] sticky top-0 bg-[#12161c]">
                    <tr>
                      <th className="py-1.5">#</th>
                      <th className="py-1.5">Angle</th>
                      <th className="py-1.5">Voltage</th>
                      <th className="py-1.5">ΔV</th>
                      <th className="py-1.5">Phase</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#242b38]/50">
                    {[...scanHistory].reverse().map((row) => (
                      <tr key={row.step} className="hover:bg-[#181d26]">
                        <td className="py-1 text-[#8b949e]">{row.step}</td>
                        <td className="py-1 text-[#e6edf3]">{row.angle}°</td>
                        <td className="py-1 text-[#fbbf24]">{row.voltage.toFixed(3)}V</td>
                        <td
                          className={`py-1 ${
                            row.deltaV > 0
                              ? 'text-[#10b981]'
                              : row.deltaV < 0
                              ? 'text-[#ef4444]'
                              : 'text-[#8b949e]'
                          }`}
                        >
                          {row.deltaV >= 0 ? '+' : ''}
                          {row.deltaV.toFixed(3)}
                        </td>
                        <td className="py-1 text-[#60a5fa] text-[10px]">{row.phase}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </PanelCard>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 7. SECTION 3: CIRCUIT LAB (INTERACTIVE CAD WIRING DIAGRAM & DRC)
// ============================================================================

interface WireDef {
  id: keyof WireStates;
  label: string;
  fromNode: string;
  fromOffset: { x: number; y: number };
  toNode: string;
  toOffset: { x: number; y: number };
  color: string;
  signalType: string;
  sourcePin: string;
  destPin: string;
  specs: string;
  purpose: string;
  mistakes: string;
}

const CircuitLabView: React.FC = () => {
  const {
    config,
    setConfig,
    wires,
    setWires,
    nodePositions,
    setNodePositions,
    resetCircuit,
    drcIssues,
    physics,
  } = useSunseeker();

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingNode, setDraggingNode] = useState<string | null>(null);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [selectedItem, setSelectedItem] = useState<{
    type: 'WIRE' | 'PIN' | 'NODE';
    id: string;
  } | null>({ type: 'WIRE', id: 'w_vs_sig' });

  const wireDefs: WireDef[] = useMemo(
    () => [
      {
        id: 'w_panel_vcc',
        label: 'Solar Panel +V → Sensor VCC',
        fromNode: 'solarPanel',
        fromOffset: { x: 165, y: 42 },
        toNode: 'voltageSensor',
        toOffset: { x: 12, y: 34 },
        color: '#ef4444',
        signalType: 'DC Power (+V)',
        sourcePin: 'Solar Panel (+)',
        destPin: 'Voltage Sensor VCC Screw Terminal',
        specs: '0–7.2V DC (6V nominal panel), up to 500mA',
        purpose: 'Feeds positive solar panel terminal into the 5:1 resistive divider.',
        mistakes: 'Reversing polarity yields 0V or negative ADC voltage that can damage ESP32.',
      },
      {
        id: 'w_panel_gnd',
        label: 'Solar Panel GND → Sensor GND',
        fromNode: 'solarPanel',
        fromOffset: { x: 165, y: 66 },
        toNode: 'voltageSensor',
        toOffset: { x: 12, y: 58 },
        color: '#64748b',
        signalType: 'Ground (GND)',
        sourcePin: 'Solar Panel (-)',
        destPin: 'Voltage Sensor GND Screw Terminal',
        specs: '0V Reference',
        purpose: 'Completes the panel load and voltage divider return path.',
        mistakes: 'Leaving panel negative floating prevents valid voltage measurement.',
      },
      {
        id: 'w_vs_sig',
        label: `Voltage Sensor S → ESP32 GPIO${config.esp32.pins.voltageSensor}`,
        fromNode: 'voltageSensor',
        fromOffset: { x: 175, y: 36 },
        toNode: 'esp32',
        toOffset: { x: 0, y: 88 },
        color: '#eab308',
        signalType: 'Analog Signal',
        sourcePin: 'Voltage Sensor S (Signal)',
        destPin: `ESP32 GPIO${config.esp32.pins.voltageSensor}`,
        specs: `Scaled V_in / ${config.voltageSensor.dividerRatio} (Live: ${physics.vAdcPinRaw.toFixed(2)}V, Max safe: 3.3V)`,
        purpose: 'Carries scaled analog voltage to ESP32 ADC1 for peak-voltage tracking.',
        mistakes: 'Connecting >16.5V to a 5:1 divider pushes >3.3V into ESP32 ADC and burns the pin.',
      },
      {
        id: 'w_vs_gnd',
        label: 'Voltage Sensor (-) → Common GND',
        fromNode: 'voltageSensor',
        fromOffset: { x: 175, y: 64 },
        toNode: 'gndRail',
        toOffset: { x: 10, y: 20 },
        color: '#64748b',
        signalType: 'Ground (GND)',
        sourcePin: 'Voltage Sensor (-)',
        destPin: 'Common Ground Rail / ESP32 GND',
        specs: '0V Common Reference',
        purpose: 'References the divided analog voltage to ESP32 ADC ground.',
        mistakes: 'Omitting sensor-to-ESP32 GND causes drifting or pegged ADC readings.',
      },
      {
        id: 'w_oled_sda',
        label: `OLED SDA → ESP32 GPIO${config.esp32.pins.oledSda}`,
        fromNode: 'esp32',
        fromOffset: { x: 170, y: 74 },
        toNode: 'oled',
        toOffset: { x: 0, y: 36 },
        color: '#3b82f6',
        signalType: 'I2C Data (SDA)',
        sourcePin: `ESP32 GPIO${config.esp32.pins.oledSda}`,
        destPin: 'SSD1306 OLED SDA',
        specs: '3.3V Open-Drain I2C (400kHz Fast Mode)',
        purpose: 'Transmits display framebuffer data to the 0.96" OLED.',
        mistakes: 'Swapping SDA and SCL or assigning to input-only pins (34–39) breaks I2C.',
      },
      {
        id: 'w_oled_scl',
        label: `OLED SCL → ESP32 GPIO${config.esp32.pins.oledScl}`,
        fromNode: 'esp32',
        fromOffset: { x: 170, y: 98 },
        toNode: 'oled',
        toOffset: { x: 0, y: 56 },
        color: '#60a5fa',
        signalType: 'I2C Clock (SCL)',
        sourcePin: `ESP32 GPIO${config.esp32.pins.oledScl}`,
        destPin: 'SSD1306 OLED SCL',
        specs: '3.3V Open-Drain I2C Clock',
        purpose: 'Synchronizes I2C data frames between ESP32 and SSD1306.',
        mistakes: 'Missing pull-ups or wrong GPIO assignment causes I2C NACK timeout.',
      },
      {
        id: 'w_oled_vcc',
        label: 'ESP32 3.3V → OLED VCC',
        fromNode: 'esp32',
        fromOffset: { x: 170, y: 48 },
        toNode: 'oled',
        toOffset: { x: 0, y: 18 },
        color: '#ef4444',
        signalType: '3.3V Regulated Power',
        sourcePin: 'ESP32 3V3 Pin',
        destPin: 'SSD1306 OLED VCC',
        specs: '3.3V DC, ~15–25mA',
        purpose: 'Safely powers the low-current OLED logic and display driver.',
        mistakes: 'Powering a 3.3V-only OLED from 5V without onboard regulator damages it.',
      },
      {
        id: 'w_oled_gnd',
        label: 'OLED GND → Common GND',
        fromNode: 'oled',
        fromOffset: { x: 0, y: 76 },
        toNode: 'gndRail',
        toOffset: { x: 140, y: 20 },
        color: '#64748b',
        signalType: 'Ground (GND)',
        sourcePin: 'SSD1306 OLED GND',
        destPin: 'Common Ground Rail',
        specs: '0V Reference',
        purpose: 'Ground return for OLED power and I2C signaling.',
        mistakes: 'Disconnected OLED ground leaves screen completely blank.',
      },
      {
        id: 'w_servo_sig',
        label: `ESP32 GPIO${config.esp32.pins.servoSignal} → Servo PWM`,
        fromNode: 'esp32',
        fromOffset: { x: 170, y: 152 },
        toNode: 'servo',
        toOffset: { x: 0, y: 34 },
        color: '#f97316',
        signalType: 'PWM Signal (50Hz)',
        sourcePin: `ESP32 GPIO${config.esp32.pins.servoSignal}`,
        destPin: `${config.servo.model} Orange Signal Wire`,
        specs: '3.3V 50Hz PWM (500–2400µs pulse width)',
        purpose: 'Commands target shaft angle (20°–160°) on the servo.',
        mistakes: 'Assigning an input-only GPIO (34–39) prevents PWM output.',
      },
      {
        id: 'w_servo_pwr',
        label:
          config.servo.powerSource === 'EXTERNAL_5V'
            ? 'External 5V → Servo VCC'
            : 'ESP32 3.3V → Servo VCC (UNSAFE)',
        fromNode:
          config.servo.powerSource === 'EXTERNAL_5V' ? 'power5v' : 'esp32',
        fromOffset:
          config.servo.powerSource === 'EXTERNAL_5V'
            ? { x: 80, y: 0 }
            : { x: 170, y: 50 },
        toNode: 'servo',
        toOffset: { x: 80, y: 92 },
        color: '#ef4444',
        signalType:
          config.servo.powerSource === 'EXTERNAL_5V'
            ? 'External 5V Supply'
            : 'UNSAFE 3.3V Rail',
        sourcePin:
          config.servo.powerSource === 'EXTERNAL_5V'
            ? 'External 5V Regulated PSU (+5V)'
            : 'ESP32 3V3 Pin (OVERLOAD RISK)',
        destPin: `${config.servo.model} Red VCC Wire`,
        specs: '5.0V DC, ≥ 1A (SG90) or ≥ 2.5A (MG996R)',
        purpose: 'Supplies high-current drive power to the servo motor coil.',
        mistakes: 'Drawing servo current from ESP32 3.3V or USB causes immediate brownouts.',
      },
      {
        id: 'w_servo_gnd',
        label: 'Servo GND → Common GND',
        fromNode: 'servo',
        fromOffset: { x: 0, y: 74 },
        toNode: 'gndRail',
        toOffset: { x: 160, y: 20 },
        color: '#64748b',
        signalType: 'Ground (GND)',
        sourcePin: `${config.servo.model} Brown GND Wire`,
        destPin: 'Common Ground Rail',
        specs: 'High-current return path',
        purpose: 'Returns servo motor current to External 5V PSU & common reference.',
        mistakes: 'Thin breadboard jumpers can cause ground bounce during servo startup.',
      },
      {
        id: 'w_common_gnd',
        label: 'ESP32 GND ↔ External 5V Common GND',
        fromNode: 'esp32',
        fromOffset: { x: 85, y: 225 },
        toNode: 'gndRail',
        toOffset: { x: 85, y: 0 },
        color: '#94a3b8',
        signalType: 'Common Ground Tie',
        sourcePin: 'ESP32 GND Pin',
        destPin: 'External 5V PSU GND / Common Rail',
        specs: '0V Shared Logic & Power Reference',
        purpose: 'Establishes a unified 0V reference between ESP32 PWM and External 5V servo.',
        mistakes: 'Forgetting common ground makes the servo twitch uncontrollably or ignore PWM.',
      },
    ],
    [config, physics.vAdcPinRaw]
  );

  // Dragging handlers for SVG nodes
  const getSvgCoords = (e: React.PointerEvent<SVGSVGElement | SVGGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const svgP = pt.matrixTransform(ctm.inverse());
    return { x: svgP.x, y: svgP.y };
  };

  const handleNodePointerDown = (
    nodeKey: string,
    e: React.PointerEvent<SVGGElement>
  ) => {
    e.stopPropagation();
    const coords = getSvgCoords(e);
    const pos = nodePositions[nodeKey];
    dragOffsetRef.current = { x: coords.x - pos.x, y: coords.y - pos.y };
    setDraggingNode(nodeKey);
    setSelectedItem({ type: 'NODE', id: nodeKey });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingNode) return;
    const coords = getSvgCoords(e);
    const nx = Math.max(10, Math.min(730, coords.x - dragOffsetRef.current.x));
    const ny = Math.max(10, Math.min(460, coords.y - dragOffsetRef.current.y));
    setNodePositions((prev) => ({ ...prev, [draggingNode]: { x: nx, y: ny } }));
  };

  const handleSvgPointerUp = () => {
    setDraggingNode(null);
  };

  const activeWire =
    selectedItem?.type === 'WIRE'
      ? wireDefs.find((w) => w.id === selectedItem.id)
      : null;

  const maxDividerOutV =
    config.voltageSensor.maxInputVoltage /
    Math.max(0.5, config.voltageSensor.dividerRatio);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-[#12161c] border border-[#242b38] rounded-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#e6edf3]">
            Interactive CAD Schematic
          </span>
          <span className="text-[#8b949e] hidden sm:inline">
            · Drag modules to rearrange · Click wires or GPIO pins to inspect
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() =>
              setConfig((prev) => ({
                ...prev,
                servo: {
                  ...prev.servo,
                  powerSource:
                    prev.servo.powerSource === 'EXTERNAL_5V'
                      ? 'ESP32_3V3'
                      : 'EXTERNAL_5V',
                },
              }))
            }
            className={`px-2.5 py-1 text-[11px] font-mono rounded border ${
              config.servo.powerSource === 'ESP32_3V3'
                ? 'bg-[#ef4444]/20 text-[#ef4444] border-[#ef4444]/50'
                : 'bg-[#181d26] text-[#10b981] border-[#242b38]'
            }`}
          >
            Servo Power:{' '}
            {config.servo.powerSource === 'EXTERNAL_5V' ? 'Ext 5V' : 'ESP 3.3V (!)'}
          </button>

          <button
            onClick={() => {
              const nextGnd = !config.servo.commonGnd;
              setConfig((prev) => ({
                ...prev,
                servo: { ...prev.servo, commonGnd: nextGnd },
              }));
              setWires((prev) => ({ ...prev, w_common_gnd: nextGnd }));
            }}
            className={`px-2.5 py-1 text-[11px] font-mono rounded border ${
              !config.servo.commonGnd || !wires.w_common_gnd
                ? 'bg-[#ef4444]/20 text-[#ef4444] border-[#ef4444]/50'
                : 'bg-[#181d26] text-[#10b981] border-[#242b38]'
            }`}
          >
            Common GND: {config.servo.commonGnd && wires.w_common_gnd ? 'TIED' : 'OPEN (!)'}
          </button>

          <button
            onClick={resetCircuit}
            className="px-2.5 py-1 text-[11px] bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] rounded flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            Reset Default
          </button>
        </div>
      </div>

      {/* Main Canvas + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* CAD SVG Canvas */}
        <div className="xl:col-span-8 bg-[#0b0d10] border border-[#242b38] rounded-md overflow-hidden">
          <svg
            ref={svgRef}
            viewBox="0 0 900 520"
            className="w-full h-auto block touch-none select-none cursor-default"
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerLeave={handleSvgPointerUp}
          >
            <defs>
              <pattern
                id="cadGrid"
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 20 0 L 0 0 0 20"
                  fill="none"
                  stroke="#171e2b"
                  strokeWidth="0.7"
                />
              </pattern>
            </defs>
            {config.ui.showGrid && (
              <rect width="900" height="520" fill="url(#cadGrid)" />
            )}

            {/* Wires Layer */}
            {wireDefs.map((w) => {
              const fromPos = nodePositions[w.fromNode];
              const toPos = nodePositions[w.toNode];
              if (!fromPos || !toPos) return null;
              const x1 = fromPos.x + w.fromOffset.x;
              const y1 = fromPos.y + w.fromOffset.y;
              const x2 = toPos.x + w.toOffset.x;
              const y2 = toPos.y + w.toOffset.y;
              const midX = (x1 + x2) / 2;
              const isConnected = wires[w.id];
              const isSelected =
                selectedItem?.type === 'WIRE' && selectedItem.id === w.id;

              const pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

              return (
                <g
                  key={w.id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedItem({ type: 'WIRE', id: w.id });
                  }}
                >
                  {/* Wider invisible hit target */}
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isConnected ? w.color : '#334155'}
                    strokeWidth={isSelected ? 3.5 : 2}
                    strokeDasharray={isConnected ? undefined : '5 5'}
                    opacity={isConnected ? (isSelected ? 1 : 0.85) : 0.45}
                  />
                  <circle cx={x1} cy={y1} r={3.5} fill={w.color} />
                  <circle cx={x2} cy={y2} r={3.5} fill={w.color} />
                </g>
              );
            })}

            {/* Draggable Module: Solar Panel */}
            <g
              transform={`translate(${nodePositions.solarPanel.x}, ${nodePositions.solarPanel.y})`}
              onPointerDown={(e) => handleNodePointerDown('solarPanel', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="165"
                height="92"
                rx="4"
                fill="#12161c"
                stroke={
                  selectedItem?.id === 'solarPanel' ? '#fbbf24' : '#334155'
                }
                strokeWidth="1.5"
              />
              <rect x="8" y="24" width="110" height="58" rx="2" fill="#1e3a8a" stroke="#38bdf8" strokeWidth="0.8" />
              <line x1="45" y1="24" x2="45" y2="82" stroke="#38bdf8" strokeWidth="0.6" />
              <line x1="82" y1="24" x2="82" y2="82" stroke="#38bdf8" strokeWidth="0.6" />
              <line x1="8" y1="53" x2="118" y2="53" stroke="#38bdf8" strokeWidth="0.6" />
              <text x="8" y="16" fill="#fbbf24" fontSize="10" fontWeight="700" fontFamily="monospace">
                6V SOLAR PANEL
              </text>
              <text x="128" y="45" fill="#ef4444" fontSize="9.5" fontFamily="monospace">+V</text>
              <text x="128" y="69" fill="#94a3b8" fontSize="9.5" fontFamily="monospace">GND</text>
            </g>

            {/* Draggable Module: 0-25V Voltage Sensor */}
            <g
              transform={`translate(${nodePositions.voltageSensor.x}, ${nodePositions.voltageSensor.y})`}
              onPointerDown={(e) => handleNodePointerDown('voltageSensor', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="175"
                height="94"
                rx="4"
                fill="#12161c"
                stroke={
                  selectedItem?.id === 'voltageSensor' ? '#eab308' : '#334155'
                }
                strokeWidth="1.5"
              />
              <text x="10" y="17" fill="#eab308" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                0–25V VOLTAGE SENSOR
              </text>
              <text x="10" y="38" fill="#ef4444" fontSize="9" fontFamily="monospace">VCC</text>
              <text x="10" y="62" fill="#94a3b8" fontSize="9" fontFamily="monospace">GND</text>
              <text x="64" y="50" fill="#8b949e" fontSize="9" fontFamily="monospace">
                {config.voltageSensor.dividerRatio}:1 DIV
              </text>
              <text x="148" y="39" fill="#eab308" fontSize="9" fontFamily="monospace">S</text>
              <text x="148" y="67" fill="#94a3b8" fontSize="9" fontFamily="monospace">(-)</text>
              <text x="10" y="84" fill="#e6edf3" fontSize="8.5" fontFamily="monospace">
                Out: {physics.vAdcPinRaw.toFixed(2)}V
              </text>
            </g>

            {/* Draggable Module: ESP32 DevKit V1 (Center) */}
            <g
              transform={`translate(${nodePositions.esp32.x}, ${nodePositions.esp32.y})`}
              onPointerDown={(e) => handleNodePointerDown('esp32', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="170"
                height="225"
                rx="5"
                fill="#141922"
                stroke={selectedItem?.id === 'esp32' ? '#3b82f6' : '#3b82f6'}
                strokeWidth="1.6"
              />
              {/* RF Shield */}
              <rect
                x="42"
                y="18"
                width="86"
                height="58"
                rx="2"
                fill="#1e293b"
                stroke="#475569"
              />
              <text
                x="85"
                y="46"
                textAnchor="middle"
                fill="#cbd5e1"
                fontSize="9.5"
                fontWeight="700"
                fontFamily="monospace"
              >
                ESP-WROOM-32
              </text>
              <text
                x="85"
                y="60"
                textAnchor="middle"
                fill="#64748b"
                fontSize="8"
                fontFamily="monospace"
              >
                DevKit V1
              </text>

              {/* Clickable ESP32 Pin Badges */}
              {[
                {
                  key: 'pin_adc',
                  side: 'L',
                  y: 88,
                  label: `GPIO${config.esp32.pins.voltageSensor} (ADC)`,
                  color: '#eab308',
                },
                {
                  key: 'pin_3v3',
                  side: 'R',
                  y: 48,
                  label: '3V3',
                  color: '#ef4444',
                },
                {
                  key: 'pin_sda',
                  side: 'R',
                  y: 74,
                  label: `GPIO${config.esp32.pins.oledSda} (SDA)`,
                  color: '#3b82f6',
                },
                {
                  key: 'pin_scl',
                  side: 'R',
                  y: 98,
                  label: `GPIO${config.esp32.pins.oledScl} (SCL)`,
                  color: '#60a5fa',
                },
                {
                  key: 'pin_pwm',
                  side: 'R',
                  y: 152,
                  label: `GPIO${config.esp32.pins.servoSignal} (PWM)`,
                  color: '#f97316',
                },
              ].map((p) => (
                <g
                  key={p.key}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedItem({ type: 'PIN', id: p.key });
                  }}
                >
                  <circle
                    cx={p.side === 'L' ? 6 : 164}
                    cy={p.y}
                    r={4}
                    fill={p.color}
                  />
                  <text
                    x={p.side === 'L' ? 14 : 156}
                    y={p.y + 3}
                    textAnchor={p.side === 'L' ? 'start' : 'end'}
                    fill="#e6edf3"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {p.label}
                  </text>
                </g>
              ))}

              {/* USB Port at Bottom */}
              <rect x="65" y="205" width="40" height="16" rx="1" fill="#475569" />
              <text
                x="85"
                y="196"
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="8"
                fontFamily="monospace"
              >
                GND (COMMON)
              </text>
            </g>

            {/* Draggable Module: SSD1306 OLED */}
            <g
              transform={`translate(${nodePositions.oled.x}, ${nodePositions.oled.y})`}
              onPointerDown={(e) => handleNodePointerDown('oled', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="165"
                height="96"
                rx="4"
                fill="#12161c"
                stroke={selectedItem?.id === 'oled' ? '#38bdf8' : '#334155'}
                strokeWidth="1.5"
              />
              <text x="48" y="16" fill="#38bdf8" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                SSD1306 OLED
              </text>
              <rect x="44" y="24" width="110" height="60" rx="2" fill="#05080d" stroke="#1e293b" />
              <text x="52" y="42" fill="#38bdf8" fontSize="8.5" fontFamily="monospace">
                V: {physics.measuredVoltage.toFixed(2)}V
              </text>
              <text x="52" y="58" fill="#e0f2fe" fontSize="8.5" fontFamily="monospace">
                I2C: 0x3C
              </text>
              <text x="8" y="21" fill="#ef4444" fontSize="8" fontFamily="monospace">VCC</text>
              <text x="8" y="39" fill="#3b82f6" fontSize="8" fontFamily="monospace">SDA</text>
              <text x="8" y="59" fill="#60a5fa" fontSize="8" fontFamily="monospace">SCL</text>
              <text x="8" y="79" fill="#94a3b8" fontSize="8" fontFamily="monospace">GND</text>
            </g>

            {/* Draggable Module: Servo Motor */}
            <g
              transform={`translate(${nodePositions.servo.x}, ${nodePositions.servo.y})`}
              onPointerDown={(e) => handleNodePointerDown('servo', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="165"
                height="92"
                rx="4"
                fill="#12161c"
                stroke={selectedItem?.id === 'servo' ? '#f97316' : '#334155'}
                strokeWidth="1.5"
              />
              <text x="10" y="17" fill="#f97316" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                {config.servo.model} SERVO MOTOR
              </text>
              <text x="10" y="37" fill="#f97316" fontSize="8.5" fontFamily="monospace">SIG (PWM)</text>
              <text x="10" y="77" fill="#94a3b8" fontSize="8.5" fontFamily="monospace">GND</text>
              <text x="64" y="86" fill="#ef4444" fontSize="8.5" fontFamily="monospace">VCC (5V)</text>
              <circle cx="128" cy="50" r="18" fill="#181d26" stroke="#475569" />
              <text x="128" y="53" textAnchor="middle" fill="#e6edf3" fontSize="8.5" fontFamily="monospace">
                SHAFT
              </text>
            </g>

            {/* Draggable Module: External 5V Power Supply */}
            <g
              transform={`translate(${nodePositions.power5v.x}, ${nodePositions.power5v.y})`}
              onPointerDown={(e) => handleNodePointerDown('power5v', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="165"
                height="68"
                rx="4"
                fill="#12161c"
                stroke="#ef4444"
                strokeWidth="1.2"
              />
              <text x="10" y="20" fill="#ef4444" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                EXTERNAL 5V PSU
              </text>
              <text x="10" y="38" fill="#8b949e" fontSize="8.5" fontFamily="monospace">
                Regulated 5.0V / 2A
              </text>
              <text x="10" y="54" fill="#10b981" fontSize="8.5" fontFamily="monospace">
                Dedicated Servo Rail
              </text>
            </g>

            {/* Draggable Module: Common Ground Rail */}
            <g
              transform={`translate(${nodePositions.gndRail.x}, ${nodePositions.gndRail.y})`}
              onPointerDown={(e) => handleNodePointerDown('gndRail', e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <rect
                width="170"
                height="42"
                rx="4"
                fill="#181d26"
                stroke={
                  config.servo.commonGnd && wires.w_common_gnd
                    ? '#10b981'
                    : '#ef4444'
                }
                strokeWidth="1.4"
              />
              <text
                x="85"
                y="25"
                textAnchor="middle"
                fill="#e6edf3"
                fontSize="9.5"
                fontWeight="700"
                fontFamily="monospace"
              >
                COMMON GND RAIL (0V)
              </text>
            </g>
          </svg>
        </div>

        {/* Right Side: Inspector + Electrical Validation (DRC) */}
        <div className="xl:col-span-4 space-y-4">
          {/* Inspector Panel */}
          <PanelCard
            title="Connection & Pin Inspector"
            subtitle="Click any wire, module, or ESP32 pin on the schematic"
          >
            {activeWire ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: activeWire.color }}
                    />
                    <span className="font-semibold text-[#e6edf3]">
                      {activeWire.label}
                    </span>
                  </div>
                  <button
                    onClick={() =>
                      setWires((prev) => ({
                        ...prev,
                        [activeWire.id]: !prev[activeWire.id],
                      }))
                    }
                    className={`px-2.5 py-1 text-[10px] font-mono rounded border ${
                      wires[activeWire.id]
                        ? 'bg-[#ef4444]/15 text-[#ef4444] border-[#ef4444]/40'
                        : 'bg-[#10b981]/15 text-[#10b981] border-[#10b981]/40'
                    }`}
                  >
                    {wires[activeWire.id] ? 'Disconnect' : 'Reconnect'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 font-mono text-[11px] bg-[#0b0d10] p-2.5 rounded border border-[#242b38]">
                  <div>
                    <span className="text-[#8b949e] block text-[9px]">SOURCE</span>
                    <span className="text-[#e6edf3]">{activeWire.sourcePin}</span>
                  </div>
                  <div>
                    <span className="text-[#8b949e] block text-[9px]">DESTINATION</span>
                    <span className="text-[#e6edf3]">{activeWire.destPin}</span>
                  </div>
                </div>

                <div>
                  <span className="text-[10px] uppercase text-[#8b949e] font-semibold">
                    Electrical Specification
                  </span>
                  <p className="text-[#fbbf24] font-mono text-[11px] mt-0.5">
                    {activeWire.specs}
                  </p>
                </div>

                <div>
                  <span className="text-[10px] uppercase text-[#8b949e] font-semibold">
                    Purpose
                  </span>
                  <p className="text-[#e6edf3] mt-0.5">{activeWire.purpose}</p>
                </div>

                <div className="p-2.5 bg-[#ef4444]/10 border border-[#ef4444]/25 rounded">
                  <span className="text-[10px] uppercase text-[#ef4444] font-semibold">
                    Common Wiring Mistake
                  </span>
                  <p className="text-[#e6edf3]/90 mt-0.5">{activeWire.mistakes}</p>
                </div>
              </div>
            ) : selectedItem?.type === 'PIN' ? (
              <div className="space-y-2.5 text-xs">
                <div className="font-semibold text-[#3b82f6] font-mono">
                  ESP32 Pin Selected: {selectedItem.id.toUpperCase()}
                </div>
                <p className="text-[#8b949e]">
                  {selectedItem.id === 'pin_adc' &&
                    `GPIO${config.esp32.pins.voltageSensor} is connected to the 0–25V Voltage Sensor analog signal (S).`}
                  {selectedItem.id === 'pin_pwm' &&
                    `GPIO${config.esp32.pins.servoSignal} drives the ${config.servo.model} servo 50Hz PWM signal wire.`}
                  {selectedItem.id === 'pin_sda' &&
                    `GPIO${config.esp32.pins.oledSda} carries I2C SDA data to the SSD1306 OLED display.`}
                  {selectedItem.id === 'pin_scl' &&
                    `GPIO${config.esp32.pins.oledScl} carries I2C SCL clock to the SSD1306 OLED display.`}
                  {selectedItem.id === 'pin_3v3' &&
                    `3.3V Regulated Output powers the SSD1306 OLED (15–25mA). Never use for servo power.`}
                </p>
              </div>
            ) : (
              <div className="text-xs text-[#8b949e]">
                Select any wire on the schematic to inspect pin mapping, toggle
                connectivity, or review electrical safety notes.
              </div>
            )}
          </PanelCard>

          {/* 0-25V Sensor ADC Safety Check */}
          <PanelCard
            title="0–25V Sensor ADC Safety Calculator"
            subtitle="ESP32 ADC max safe input = 3.3V"
          >
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between font-mono text-[11px]">
                <span className="text-[#8b949e]">Divider Ratio:</span>
                <span className="text-[#e6edf3]">
                  {config.voltageSensor.dividerRatio.toFixed(1)}:1
                </span>
              </div>
              <div className="flex justify-between font-mono text-[11px]">
                <span className="text-[#8b949e]">
                  Output @ {config.voltageSensor.maxInputVoltage}V Max:
                </span>
                <span
                  className={
                    maxDividerOutV > config.voltageSensor.adcSafetyThreshold
                      ? 'text-[#ef4444] font-semibold'
                      : 'text-[#10b981] font-semibold'
                  }
                >
                  {maxDividerOutV.toFixed(2)}V{' '}
                  {maxDividerOutV > config.voltageSensor.adcSafetyThreshold
                    ? '(NOT SAFE FOR ESP32)'
                    : '(SAFE)'}
                </span>
              </div>
              <div className="flex justify-between font-mono text-[11px]">
                <span className="text-[#8b949e]">Live Output (6V Panel):</span>
                <span className="text-[#10b981]">
                  {physics.vAdcPinRaw.toFixed(2)}V (Safe ≤{' '}
                  {config.voltageSensor.adcSafetyThreshold}V)
                </span>
              </div>
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-[#8b949e]">Adjustable Safety Limit</span>
                  <span className="font-mono text-[#fbbf24]">
                    {config.voltageSensor.adcSafetyThreshold.toFixed(1)}V
                  </span>
                </div>
                <input
                  type="range"
                  min={2.5}
                  max={3.6}
                  step={0.1}
                  value={config.voltageSensor.adcSafetyThreshold}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      voltageSensor: {
                        ...prev.voltageSensor,
                        adcSafetyThreshold: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-[#f59e0b]"
                />
              </div>
            </div>
          </PanelCard>
        </div>
      </div>

      {/* Live Electrical Design Rule Check (DRC) */}
      <PanelCard
        title="Live Electrical Validation (DRC)"
        subtitle="Automatically evaluates GPIO validity, power rails, common ground, and ADC voltage limits"
        rightSlot={
          <span
            className={`px-2 py-0.5 text-[10px] font-mono rounded ${
              drcIssues.some((i) => i.severity === 'CRITICAL')
                ? 'bg-[#ef4444]/20 text-[#ef4444]'
                : drcIssues.length > 0
                ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                : 'bg-[#10b981]/20 text-[#10b981]'
            }`}
          >
            {drcIssues.length} ACTIVE CHECKS
          </span>
        }
      >
        {drcIssues.length === 0 ? (
          <div className="flex items-center gap-2 text-xs text-[#10b981]">
            <CheckCircle2 className="w-4 h-4" />
            All electrical checks passed. Circuit is safe for ESP32 bench power-up.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {drcIssues.map((issue) => (
              <div
                key={issue.id}
                className={`p-3 rounded border text-xs ${
                  issue.severity === 'CRITICAL'
                    ? 'bg-[#ef4444]/10 border-[#ef4444]/40'
                    : 'bg-[#f59e0b]/10 border-[#f59e0b]/35'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold mb-1">
                  {issue.severity === 'CRITICAL' ? (
                    <XCircle className="w-4 h-4 text-[#ef4444] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#fbbf24] shrink-0" />
                  )}
                  <span
                    className={
                      issue.severity === 'CRITICAL'
                        ? 'text-[#ef4444]'
                        : 'text-[#fbbf24]'
                    }
                  >
                    [{issue.severity}] {issue.title}
                  </span>
                </div>
                <p className="text-[#e6edf3]/85 text-[11px] leading-relaxed">
                  {issue.detail}
                </p>
                <p className="text-[#8b949e] text-[11px] mt-1.5 font-mono">
                  FIX: {issue.recommendation}
                </p>
              </div>
            ))}
          </div>
        )}
      </PanelCard>
    </div>
  );
};

// ============================================================================
// 8. SECTION 4: CONNECTION GUIDE
// ============================================================================

const ConnectionGuideView: React.FC = () => {
  const { config } = useSunseeker();
  const [filter, setFilter] = useState<string>('ALL');
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({
    1: true,
  });

  const wiringRows = [
    {
      group: 'VOLTAGE_SENSOR',
      component: '0–25V Voltage Sensor',
      compPin: 'S (Analog Out)',
      espPin: `GPIO${config.esp32.pins.voltageSensor}`,
      color: '#eab308',
      colorName: 'Yellow',
      purpose: 'Divided solar panel voltage to ESP32 ADC1',
      notes: 'Keep V_in ≤ 16.5V on 5:1 divider so ADC pin stays ≤ 3.3V.',
    },
    {
      group: 'VOLTAGE_SENSOR',
      component: '0–25V Voltage Sensor',
      compPin: '(-) GND',
      espPin: 'GND',
      color: '#64748b',
      colorName: 'Black',
      purpose: 'Analog ground reference',
      notes: 'Must share ground with ESP32 for accurate ADC quantization.',
    },
    {
      group: 'SOLAR_PANEL',
      component: '6V Solar Panel',
      compPin: 'Positive (+)',
      espPin: 'Sensor VCC Terminal',
      color: '#ef4444',
      colorName: 'Red',
      purpose: 'Panel positive output into divider + load resistor',
      notes: `Parallel fixed load resistor R_L (${config.solarPanel.loadResistance}Ω) across panel terminals.`,
    },
    {
      group: 'SOLAR_PANEL',
      component: '6V Solar Panel',
      compPin: 'Negative (-)',
      espPin: 'Sensor GND Terminal',
      color: '#64748b',
      colorName: 'Black',
      purpose: 'Panel negative return',
      notes: 'Verify polarity with multimeter before connecting.',
    },
    {
      group: 'SERVO',
      component: `${config.servo.model} Servo`,
      compPin: 'Signal (Orange)',
      espPin: `GPIO${config.esp32.pins.servoSignal}`,
      color: '#f97316',
      colorName: 'Orange',
      purpose: '50Hz PWM angular position command',
      notes: '3.3V logic PWM cleanly triggers SG90 and MG996R servos.',
    },
    {
      group: 'SERVO',
      component: `${config.servo.model} Servo`,
      compPin: 'VCC (Red)',
      espPin: 'External 5V (+)',
      color: '#ef4444',
      colorName: 'Red',
      purpose: 'Dedicated high-current actuator power',
      notes: 'NEVER power servo from ESP32 3.3V pin.',
    },
    {
      group: 'SERVO',
      component: `${config.servo.model} Servo`,
      compPin: 'GND (Brown)',
      espPin: 'Common GND',
      color: '#64748b',
      colorName: 'Black',
      purpose: 'Servo power & PWM return',
      notes: 'Tie directly to External 5V PSU GND and ESP32 GND.',
    },
    {
      group: 'OLED',
      component: 'SSD1306 0.96" OLED',
      compPin: 'SDA',
      espPin: `GPIO${config.esp32.pins.oledSda}`,
      color: '#3b82f6',
      colorName: 'Blue',
      purpose: 'I2C bidirectional data line',
      notes: 'Default ESP32 hardware I2C SDA pin is GPIO21.',
    },
    {
      group: 'OLED',
      component: 'SSD1306 0.96" OLED',
      compPin: 'SCL',
      espPin: `GPIO${config.esp32.pins.oledScl}`,
      color: '#60a5fa',
      colorName: 'Light Blue',
      purpose: 'I2C clock line',
      notes: 'Default ESP32 hardware I2C SCL pin is GPIO22.',
    },
    {
      group: 'OLED',
      component: 'SSD1306 0.96" OLED',
      compPin: 'VCC',
      espPin: '3.3V',
      color: '#ef4444',
      colorName: 'Red',
      purpose: 'OLED logic power supply',
      notes: 'Draws ~20mA; safe to power from ESP32 3.3V rail.',
    },
    {
      group: 'OLED',
      component: 'SSD1306 0.96" OLED',
      compPin: 'GND',
      espPin: 'GND',
      color: '#64748b',
      colorName: 'Black',
      purpose: 'OLED ground return',
      notes: 'Connect to ESP32 GND rail.',
    },
    {
      group: 'POWER',
      component: 'External 5V Supply',
      compPin: 'GND (-)',
      espPin: 'ESP32 GND',
      color: '#94a3b8',
      colorName: 'Black / Common',
      purpose: 'Common Ground Reference Tie',
      notes: 'Mandatory for stable PWM signaling without jitter.',
    },
  ];

  const filteredRows =
    filter === 'ALL' ? wiringRows : wiringRows.filter((r) => r.group === filter);

  const steps = [
    'Disconnect USB and External 5V power before assembling any wiring.',
    'Mount the 6V solar panel on the servo horn and wire a fixed load resistor (e.g., 20Ω, 2W) across the panel terminals.',
    'Connect Solar Panel (+) and (-) to the 0–25V Voltage Sensor screw terminals (VCC / GND).',
    `Wire Voltage Sensor S → ESP32 GPIO${config.esp32.pins.voltageSensor} (Yellow) and (-) → ESP32 GND (Black).`,
    `Connect SSD1306 OLED: VCC → 3.3V, GND → GND, SDA → GPIO${config.esp32.pins.oledSda}, SCL → GPIO${config.esp32.pins.oledScl}.`,
    `Connect ${config.servo.model} Servo: Orange Signal → GPIO${config.esp32.pins.servoSignal}, Red VCC → External 5V (+), Brown GND → External 5V (-).`,
    'Tie External 5V GND directly to ESP32 GND to establish Common Ground.',
    'Verify with a multimeter that Voltage Sensor output at GPIO34 is ≤ 3.3V before powering on.',
  ];

  return (
    <div className="space-y-4">
      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'ALL', label: 'All Connections' },
          { id: 'VOLTAGE_SENSOR', label: 'Voltage Sensor' },
          { id: 'SERVO', label: 'Servo Motor' },
          { id: 'OLED', label: 'SSD1306 OLED' },
          { id: 'SOLAR_PANEL', label: 'Solar Panel' },
          { id: 'POWER', label: 'Power & Ground' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-mono rounded border transition-colors ${
              filter === tab.id
                ? 'bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50'
                : 'bg-[#12161c] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Wiring Reference Table */}
      <PanelCard
        title="Exact Hardware Wiring Reference"
        subtitle="Dynamically reflects your current GPIO pin assignments"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-[10px] uppercase text-[#8b949e] border-b border-[#242b38]">
              <tr>
                <th className="py-2 pr-3">Component</th>
                <th className="py-2 pr-3">Pin</th>
                <th className="py-2 pr-3">ESP32 / Rail</th>
                <th className="py-2 pr-3">Wire Color</th>
                <th className="py-2 pr-3">Purpose</th>
                <th className="py-2">Electrical Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242b38]/60">
              {filteredRows.map((row, idx) => (
                <tr key={idx} className="hover:bg-[#181d26]">
                  <td className="py-2.5 pr-3 font-medium text-[#e6edf3]">
                    {row.component}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#cbd5e1]">
                    {row.compPin}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#fbbf24]">
                    {row.espPin}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: row.color }}
                      />
                      {row.colorName}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-[#e6edf3]/90">{row.purpose}</td>
                  <td className="py-2.5 text-[#8b949e] text-[11px]">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PanelCard>

      {/* Step-by-Step Assembly Checklist */}
      <PanelCard
        title="Step-by-Step Bench Assembly Checklist"
        subtitle="Check off each step before powering your physical prototype"
      >
        <div className="space-y-2">
          {steps.map((text, idx) => {
            const stepNum = idx + 1;
            const done = !!checkedSteps[stepNum];
            return (
              <button
                key={stepNum}
                onClick={() =>
                  setCheckedSteps((prev) => ({ ...prev, [stepNum]: !prev[stepNum] }))
                }
                className={`w-full text-left p-2.5 rounded border flex items-start gap-3 transition-colors ${
                  done
                    ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#e6edf3]'
                    : 'bg-[#181d26] border-[#242b38] text-[#cbd5e1] hover:border-[#3b475c]'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded flex items-center justify-center shrink-0 mt-0.5 border font-mono text-[10px] ${
                    done
                      ? 'bg-[#10b981] border-[#10b981] text-[#0b0d10]'
                      : 'border-[#475569] text-[#8b949e]'
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : stepNum}
                </span>
                <span className={`text-xs ${done ? 'line-through opacity-75' : ''}`}>
                  {text}
                </span>
              </button>
            );
          })}
        </div>
      </PanelCard>
    </div>
  );
};

// ============================================================================
// 9. SECTION 5: COMPONENT CONFIGURATION
// ============================================================================

const ComponentConfigView: React.FC = () => {
  const { config, setConfig, resetConfig, drcIssues } = useSunseeker();
  const [tab, setTab] = useState<
    'esp32' | 'solar' | 'sensor' | 'servo' | 'tracking'
  >('esp32');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'esp32', label: 'ESP32 & Pins' },
            { id: 'solar', label: 'Solar Panel' },
            { id: 'sensor', label: 'Voltage Sensor' },
            { id: 'servo', label: 'Servo Motor' },
            { id: 'tracking', label: 'Tracking Algorithm' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 text-xs font-mono rounded border transition-colors ${
                tab === t.id
                  ? 'bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50'
                  : 'bg-[#12161c] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          onClick={resetConfig}
          className="px-3 py-1.5 text-xs bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] rounded flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset All to Defaults
        </button>
      </div>

      {/* Inline DRC Alert Strip if any critical issues exist */}
      {drcIssues.some((i) => i.severity === 'CRITICAL') && (
        <div className="p-3 bg-[#ef4444]/10 border border-[#ef4444]/40 rounded-md flex items-start gap-2.5 text-xs text-[#ef4444]">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Electrical Configuration Warning: </span>
            {drcIssues
              .filter((i) => i.severity === 'CRITICAL')
              .map((i) => i.title)
              .join(' · ')}
          </div>
        </div>
      )}

      {tab === 'esp32' && (
        <PanelCard
          title="ESP32 Microcontroller & GPIO Assignments"
          subtitle="All pin changes immediately synchronize with Circuit Lab and DRC validation"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-[#8b949e] mb-1">Board Model</label>
              <select
                value={config.esp32.boardType}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: { ...p.esp32, boardType: e.target.value },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value="ESP32 DevKit V1 (30-Pin)">ESP32 DevKit V1 (30-Pin)</option>
                <option value="ESP32 DevKitC (38-Pin)">ESP32 DevKitC (38-Pin)</option>
                <option value="ESP32-S3 DevKit">ESP32-S3 DevKit</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">
                Voltage Sensor Analog Pin (Default: GPIO34)
              </label>
              <select
                value={config.esp32.pins.voltageSensor}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      pins: { ...p.esp32.pins, voltageSensor: Number(e.target.value) },
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#fbbf24] font-mono"
              >
                {ESP32_GPIO_LIST.map((g) => (
                  <option key={g.pin} value={g.pin}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">
                Servo PWM Signal Pin (Default: GPIO18)
              </label>
              <select
                value={config.esp32.pins.servoSignal}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      pins: { ...p.esp32.pins, servoSignal: Number(e.target.value) },
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#f97316] font-mono"
              >
                {ESP32_GPIO_LIST.map((g) => (
                  <option key={g.pin} value={g.pin}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">
                OLED I2C SDA Pin (Default: GPIO21)
              </label>
              <select
                value={config.esp32.pins.oledSda}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      pins: { ...p.esp32.pins, oledSda: Number(e.target.value) },
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#3b82f6] font-mono"
              >
                {ESP32_GPIO_LIST.map((g) => (
                  <option key={g.pin} value={g.pin}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">
                OLED I2C SCL Pin (Default: GPIO22)
              </label>
              <select
                value={config.esp32.pins.oledScl}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      pins: { ...p.esp32.pins, oledScl: Number(e.target.value) },
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#60a5fa] font-mono"
              >
                {ESP32_GPIO_LIST.map((g) => (
                  <option key={g.pin} value={g.pin}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">ADC Attenuation</label>
              <select
                value={config.esp32.adcAttenuation}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      adcAttenuation: e.target.value as AdcAttenuation,
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value="11dB">11 dB (0 – 3.3V Full Scale)</option>
                <option value="6dB">6 dB (0 – 2.2V Full Scale)</option>
                <option value="2.5dB">2.5 dB (0 – 1.5V Full Scale)</option>
                <option value="0dB">0 dB (0 – 1.1V Full Scale)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">ADC Resolution</label>
              <select
                value={config.esp32.adcResolution}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      adcResolution: Number(e.target.value) as 9 | 10 | 11 | 12,
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value={12}>12-bit (0 – 4095)</option>
                <option value={11}>11-bit (0 – 2047)</option>
                <option value={10}>10-bit (0 – 1023)</option>
                <option value={9}>9-bit (0 – 511)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">Wi-Fi Radio Mode</label>
              <select
                value={config.esp32.wifiMode}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    esp32: {
                      ...p.esp32,
                      wifiMode: e.target.value as 'OFF' | 'STA' | 'AP',
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value="OFF">OFF (Lowest Power)</option>
                <option value="AP">Access Point (SUNSEEKER-LAB)</option>
                <option value="STA">Station (Local LAN)</option>
              </select>
            </div>
          </div>
        </PanelCard>
      )}

      {tab === 'solar' && (
        <PanelCard
          title="6V Solar Panel & Load Parameters"
          subtitle="Directly drives the deterministic photovoltaic voltage and power equations"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {[
              {
                label: 'Rated Voltage (V_mp)',
                key: 'ratedVoltage',
                min: 3,
                max: 12,
                step: 0.2,
                unit: 'V',
              },
              {
                label: 'Open-Circuit Voltage (V_oc)',
                key: 'voc',
                min: 4,
                max: 15,
                step: 0.2,
                unit: 'V',
              },
              {
                label: 'Rated Current (I_mp)',
                key: 'ratedCurrent',
                min: 0.1,
                max: 2.0,
                step: 0.05,
                unit: 'A',
              },
              {
                label: 'Fixed Load Resistance (R_L)',
                key: 'loadResistance',
                min: 5,
                max: 200,
                step: 1,
                unit: 'Ω',
              },
              {
                label: 'Panel Calibration Factor',
                key: 'calibrationFactor',
                min: 0.7,
                max: 1.3,
                step: 0.02,
                unit: '×',
              },
            ].map((field) => {
              const val = config.solarPanel[
                field.key as keyof typeof config.solarPanel
              ] as number;
              return (
                <div key={field.key}>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#8b949e]">{field.label}</span>
                    <span className="font-mono text-[#fbbf24]">
                      {val} {field.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={val}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        solarPanel: {
                          ...p.solarPanel,
                          [field.key]: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-[#f59e0b]"
                  />
                </div>
              );
            })}
            <div>
              <label className="block text-[#8b949e] mb-1">Panel Physical Size</label>
              <input
                type="text"
                value={config.solarPanel.panelSize}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    solarPanel: { ...p.solarPanel, panelSize: e.target.value },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              />
            </div>
          </div>
        </PanelCard>
      )}

      {tab === 'sensor' && (
        <PanelCard
          title="DC 0–25V Voltage Sensor Module"
          subtitle="5:1 resistive divider scaling and calibration controls"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {[
              {
                label: 'Max Rated Input Voltage',
                key: 'maxInputVoltage',
                min: 10,
                max: 30,
                step: 1,
                unit: 'V',
              },
              {
                label: 'Voltage Divider Ratio',
                key: 'dividerRatio',
                min: 2.0,
                max: 10.0,
                step: 0.1,
                unit: ':1',
              },
              {
                label: 'Calibration Offset',
                key: 'calibrationOffset',
                min: -0.5,
                max: 0.5,
                step: 0.01,
                unit: 'V',
              },
              {
                label: 'Calibration Multiplier',
                key: 'calibrationMultiplier',
                min: 0.85,
                max: 1.15,
                step: 0.01,
                unit: '×',
              },
            ].map((field) => {
              const val = config.voltageSensor[
                field.key as keyof typeof config.voltageSensor
              ] as number;
              return (
                <div key={field.key}>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#8b949e]">{field.label}</span>
                    <span className="font-mono text-[#fbbf24]">
                      {val} {field.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={val}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        voltageSensor: {
                          ...p.voltageSensor,
                          [field.key]: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-[#f59e0b]"
                  />
                </div>
              );
            })}
          </div>
        </PanelCard>
      )}

      {tab === 'servo' && (
        <PanelCard
          title="Servo Actuator Configuration"
          subtitle="Mechanical rotation limits, model selection, and power rail"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-[#8b949e] mb-1">Servo Model</label>
              <select
                value={config.servo.model}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    servo: { ...p.servo, model: e.target.value as ServoModel },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value="SG90">SG90 Micro Servo (1.8 kg·cm, Default)</option>
                <option value="MG996R">MG996R Metal Gear (10 kg·cm, High Torque)</option>
              </select>
            </div>

            <div>
              <label className="block text-[#8b949e] mb-1">Power Supply Rail</label>
              <select
                value={config.servo.powerSource}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    servo: {
                      ...p.servo,
                      powerSource: e.target.value as ServoPowerSource,
                    },
                  }))
                }
                className="w-full bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2 text-[#e6edf3] font-mono"
              >
                <option value="EXTERNAL_5V">External Regulated 5V (Recommended)</option>
                <option value="ESP32_3V3">ESP32 3.3V Pin (Unsafe — Triggers DRC)</option>
              </select>
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-[#8b949e]">Minimum Angle</span>
                <span className="font-mono text-[#10b981]">{config.servo.minAngle}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={60}
                value={config.servo.minAngle}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    servo: { ...p.servo, minAngle: Number(e.target.value) },
                  }))
                }
                className="w-full accent-[#10b981]"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-[#8b949e]">Maximum Angle</span>
                <span className="font-mono text-[#10b981]">{config.servo.maxAngle}°</span>
              </div>
              <input
                type="range"
                min={120}
                max={180}
                value={config.servo.maxAngle}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    servo: { ...p.servo, maxAngle: Number(e.target.value) },
                  }))
                }
                className="w-full accent-[#10b981]"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-[#8b949e]">Initial Center Angle</span>
                <span className="font-mono text-[#fbbf24]">
                  {config.servo.initialAngle}°
                </span>
              </div>
              <input
                type="range"
                min={config.servo.minAngle}
                max={config.servo.maxAngle}
                value={config.servo.initialAngle}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    servo: { ...p.servo, initialAngle: Number(e.target.value) },
                  }))
                }
                className="w-full accent-[#f59e0b]"
              />
            </div>
          </div>
        </PanelCard>
      )}

      {tab === 'tracking' && (
        <PanelCard
          title="Coarse-to-Fine Tracking Parameters"
          subtitle="Tune step increments, sampling delays, and comparison tolerance"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {[
              { label: 'Coarse Scan Step', key: 'coarseStep', min: 5, max: 20, step: 1, unit: '°' },
              { label: 'Fine Scan Step', key: 'fineStep', min: 1, max: 5, step: 1, unit: '°' },
              { label: 'Scan Interval', key: 'scanIntervalMs', min: 150, max: 1200, step: 50, unit: 'ms' },
              { label: 'Voltage Averaging Samples', key: 'averagingSamples', min: 1, max: 20, step: 1, unit: 'samples' },
              { label: 'Stabilization Delay', key: 'stabilizationDelayMs', min: 20, max: 400, step: 20, unit: 'ms' },
              { label: 'Voltage Comparison Tolerance', key: 'voltageTolerance', min: 0.002, max: 0.1, step: 0.002, unit: 'V' },
            ].map((field) => {
              const val = config.tracking[
                field.key as keyof typeof config.tracking
              ] as number;
              return (
                <div key={field.key}>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#8b949e]">{field.label}</span>
                    <span className="font-mono text-[#fbbf24]">
                      {val} {field.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={val}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        tracking: {
                          ...p.tracking,
                          [field.key]: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full accent-[#f59e0b]"
                  />
                </div>
              );
            })}
          </div>
        </PanelCard>
      )}
    </div>
  );
};

// ============================================================================
// 10. SECTION 6: TRACKING ALGORITHM VISUALIZER
// ============================================================================

const TrackingAlgorithmView: React.FC = () => {
  const {
    config,
    setConfig,
    panelAngle,
    physics,
    algoState,
    isTrackingRunning,
    startTracking,
    pauseTracking,
    stepTracking,
    resetTracking,
    scanHistory,
  } = useSunseeker();

  const stages: { id: AlgoPhase[]; label: string; desc: string }[] = [
    { id: ['INIT_CENTER'], label: '1. Center (90°)', desc: 'Measure V0' },
    {
      id: ['COARSE_PROBE', 'COARSE_SCAN'],
      label: `2. Coarse (${config.tracking.coarseStep}°)`,
      desc: 'Find Peak Region',
    },
    {
      id: ['FINE_INIT', 'FINE_SCAN'],
      label: `3. Fine (${config.tracking.fineStep}°)`,
      desc: 'Resolve Peak',
    },
    { id: ['LOCKING', 'LOCKED'], label: '4. Final Lock', desc: 'Hold Vmax' },
  ];

  const sortedScan = useMemo(
    () => [...scanHistory].sort((a, b) => a.angle - b.angle),
    [scanHistory]
  );

  return (
    <div className="space-y-4">
      {/* Controls & State Machine Pipeline */}
      <PanelCard
        title="Voltage-Based Search State Machine"
        subtitle="The controller has zero knowledge of the sun's true angle—it discovers the peak strictly through voltage comparisons"
        rightSlot={
          <div className="flex items-center gap-1.5">
            {!isTrackingRunning ? (
              <button
                onClick={startTracking}
                className="px-3 py-1.5 bg-[#f59e0b] text-[#0b0d10] font-semibold text-xs rounded flex items-center gap-1"
              >
                <Play className="w-3.5 h-3.5" /> Run
              </button>
            ) : (
              <button
                onClick={pauseTracking}
                className="px-3 py-1.5 bg-[#ef4444]/20 text-[#ef4444] border border-[#ef4444]/40 font-semibold text-xs rounded flex items-center gap-1"
              >
                <Pause className="w-3.5 h-3.5" /> Pause
              </button>
            )}
            <button
              onClick={stepTracking}
              className="px-3 py-1.5 bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] text-xs rounded flex items-center gap-1"
            >
              <StepForward className="w-3.5 h-3.5 text-[#3b82f6]" /> Step
            </button>
            <button
              onClick={resetTracking}
              className="px-2.5 py-1.5 bg-[#181d26] hover:bg-[#242b38] text-[#8b949e] border border-[#242b38] text-xs rounded"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {stages.map((st) => {
            const active = st.id.includes(algoState.phase);
            return (
              <div
                key={st.label}
                className={`p-3 rounded border transition-colors ${
                  active
                    ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                    : 'bg-[#181d26] border-[#242b38] text-[#8b949e]'
                }`}
              >
                <div className="text-xs font-mono font-semibold">{st.label}</div>
                <div className="text-[11px] opacity-80 mt-0.5">{st.desc}</div>
              </div>
            );
          })}
        </div>
        <div className="mt-3 text-xs font-mono text-[#e6edf3] bg-[#0b0d10] border border-[#242b38] rounded px-3 py-2">
          STATUS: {algoState.lastNote}
        </div>
      </PanelCard>

      {/* Live Algorithm Telemetry */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        <KpiTile label="Current Angle" value={`${panelAngle.toFixed(0)}°`} />
        <KpiTile
          label="Measured V"
          value={`${physics.measuredVoltage.toFixed(3)}V`}
          accent="amber"
        />
        <KpiTile
          label="Previous V"
          value={`${algoState.prevVoltage.toFixed(3)}V`}
        />
        <KpiTile
          label="Highest V"
          value={`${algoState.bestVoltage.toFixed(3)}V`}
          accent="green"
        />
        <KpiTile
          label="Best Angle"
          value={`${algoState.bestAngle}°`}
          accent="green"
        />
        <KpiTile
          label="Scan Direction"
          value={algoState.scanDir > 0 ? '+CW (+1)' : '-CCW (-1)'}
          accent="blue"
        />
        <KpiTile label="State" value={algoState.phase} accent="amber" />
      </div>

      {/* Voltage vs Angle Graph with Candidate Region Highlight */}
      <PanelCard
        title="Voltage vs. Panel Angle — Sweep Visualization"
        subtitle="Shaded band indicates the Fine Scan candidate region around the coarse peak"
      >
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={sortedScan}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1f2735" />
              <XAxis
                dataKey="angle"
                type="number"
                domain={[config.servo.minAngle, config.servo.maxAngle]}
                stroke="#6e7b8e"
                fontSize={10}
                unit="°"
              />
              <YAxis
                domain={[0, Math.ceil(config.solarPanel.voc)]}
                stroke="#6e7b8e"
                fontSize={10}
                unit="V"
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#12161c',
                  borderColor: '#242b38',
                  fontSize: '11px',
                }}
              />
              {algoState.stepCount > 1 && (
                <ReferenceArea
                  x1={algoState.fineStartAngle}
                  x2={algoState.fineEndAngle}
                  fill="#3b82f6"
                  fillOpacity={0.12}
                />
              )}
              {algoState.bestVoltage > 0 && (
                <ReferenceLine
                  x={algoState.bestAngle}
                  stroke="#10b981"
                  strokeDasharray="4 4"
                  label={{
                    value: `Peak ${algoState.bestAngle}°`,
                    fill: '#10b981',
                    fontSize: 10,
                    position: 'top',
                  }}
                />
              )}
              <Line
                type="monotone"
                dataKey="voltage"
                stroke="#f59e0b"
                strokeWidth={2}
                dot={{ r: 3.5, fill: '#fbbf24' }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </PanelCard>

      {/* Scientific Note: Voltage Optimization vs MPPT + Interactive Load Slider */}
      <PanelCard
        title="Scientific Note: Fixed-Load Voltage Optimization vs. Full MPPT"
        subtitle="Interactive demonstration of P = V² / R_L under varying resistive loads"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-7 space-y-2 text-xs text-[#8b949e] leading-relaxed">
            <p>
              <strong className="text-[#e6edf3]">Important Engineering Distinction:</strong>{' '}
              SUNSEEKER performs <span className="text-[#fbbf24]">voltage-based angular optimization under a fixed resistive load</span>,
              not a conventional LDR tracker and not a full DC-DC Maximum Power Point Tracking (MPPT) controller.
            </p>
            <p>
              For a constant resistive load <span className="font-mono text-[#e6edf3]">R_L</span>,
              power is strictly monotonic with terminal voltage:{' '}
              <span className="font-mono text-[#10b981]">P = V² / R_L</span>. Therefore, finding
              the angle that maximizes voltage simultaneously maximizes delivered load power at that
              fixed load. A full MPPT controller additionally varies the effective load impedance
              electronically (via a buck/boost converter) to match the solar cell&apos;s internal
              resistance <span className="font-mono text-[#e6edf3]">r_int</span>.
            </p>
          </div>

          <div className="lg:col-span-5 bg-[#0b0d10] border border-[#242b38] rounded p-3.5 space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#8b949e]">Experiment Load Resistance (R_L)</span>
                <span className="font-mono text-[#fbbf24]">
                  {config.solarPanel.loadResistance} Ω
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={150}
                step={1}
                value={config.solarPanel.loadResistance}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    solarPanel: {
                      ...p.solarPanel,
                      loadResistance: Number(e.target.value),
                    },
                  }))
                }
                className="w-full accent-[#f59e0b]"
              />
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono text-center">
              <div className="bg-[#12161c] p-2 rounded border border-[#242b38]">
                <div className="text-[9px] text-[#8b949e]">VOLTAGE</div>
                <div className="text-sm text-[#fbbf24]">
                  {physics.vPanelTrue.toFixed(2)}V
                </div>
              </div>
              <div className="bg-[#12161c] p-2 rounded border border-[#242b38]">
                <div className="text-[9px] text-[#8b949e]">CURRENT</div>
                <div className="text-sm text-[#e6edf3]">
                  {(physics.currentA * 1000).toFixed(0)}mA
                </div>
              </div>
              <div className="bg-[#12161c] p-2 rounded border border-[#242b38]">
                <div className="text-[9px] text-[#8b949e]">P = V²/R</div>
                <div className="text-sm text-[#10b981]">
                  {(physics.powerW * 1000).toFixed(0)}mW
                </div>
              </div>
            </div>
          </div>
        </div>
      </PanelCard>
    </div>
  );
};

// ============================================================================
// 11. SECTION 7: VIRTUAL INSTRUMENTS
// ============================================================================

const VirtualInstrumentsView: React.FC = () => {
  const {
    config,
    wires,
    panelAngle,
    physics,
    algoState,
    timeSeries,
    scanHistory,
    serialLogs,
    clearSerialLogs,
  } = useSunseeker();

  const [dmmMode, setDmmMode] = useState<'VPANEL' | 'VADC' | 'CURR' | 'PWR' | 'RES'>('VPANEL');
  const [logFilter, setLogFilter] = useState<'ALL' | 'SCAN' | 'WARN' | 'SYS'>('ALL');

  const oledOnline =
    wires.w_oled_sda && wires.w_oled_scl && wires.w_oled_vcc && wires.w_oled_gnd;

  const dmmReadout = useMemo(() => {
    switch (dmmMode) {
      case 'VPANEL':
        return { val: physics.vPanelTrue.toFixed(3), unit: 'V DC', label: 'SOLAR PANEL TERMINAL' };
      case 'VADC':
        return {
          val: physics.vAdcPinRaw.toFixed(3),
          unit: 'V DC',
          label: `ESP32 GPIO${config.esp32.pins.voltageSensor} ADC PIN`,
        };
      case 'CURR':
        return {
          val: (physics.currentA * 1000).toFixed(1),
          unit: 'mA DC',
          label: 'LOAD CURRENT (I = V/R)',
        };
      case 'PWR':
        return {
          val: (physics.powerW * 1000).toFixed(1),
          unit: 'mW',
          label: 'DELIVERED POWER (V²/R)',
        };
      case 'RES':
        return {
          val: config.solarPanel.loadResistance.toFixed(1),
          unit: 'Ω',
          label: 'FIXED LOAD RESISTANCE',
        };
    }
  }, [dmmMode, physics, config]);

  const filteredLogs = useMemo(() => {
    if (logFilter === 'ALL') return serialLogs;
    if (logFilter === 'WARN')
      return serialLogs.filter((l) => l.level === 'WARN' || l.level === 'ERR');
    if (logFilter === 'SCAN')
      return serialLogs.filter((l) => l.level === 'SCAN' || l.level === 'LOCK');
    return serialLogs.filter((l) => l.level === 'SYS');
  }, [serialLogs, logFilter]);

  return (
    <div className="space-y-4">
      {/* Top Bench: Virtual OLED + Digital Multimeter */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Virtual SSD1306 0.96" OLED */}
        <PanelCard
          title='Virtual SSD1306 0.96" OLED (128×64 I2C)'
          subtitle={`I2C 0x3C · SDA:GPIO${config.esp32.pins.oledSda} · SCL:GPIO${config.esp32.pins.oledScl}`}
          rightSlot={
            <span
              className={`px-2 py-0.5 text-[10px] font-mono rounded ${
                oledOnline
                  ? 'bg-[#10b981]/20 text-[#10b981]'
                  : 'bg-[#ef4444]/20 text-[#ef4444]'
              }`}
            >
              {oledOnline ? 'ONLINE' : 'NO SIGNAL'}
            </span>
          }
        >
          <div className="bg-[#080a0e] border-4 border-[#1f2937] rounded-md p-4 max-w-md mx-auto shadow-inner">
            {oledOnline ? (
              <div className="font-mono text-[#38bdf8] space-y-2">
                <div className="flex justify-between text-[11px] border-b border-[#38bdf8]/30 pb-1 text-[#fbbf24]">
                  <span>SUNSEEKER v1.0</span>
                  <span>{algoState.phase}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <div className="text-[10px] opacity-70">PANEL VOLT</div>
                    <div className="text-2xl font-bold text-[#e0f2fe]">
                      {physics.measuredVoltage.toFixed(2)}V
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] opacity-70">SERVO ANG</div>
                    <div className="text-2xl font-bold text-[#e0f2fe]">
                      {panelAngle.toFixed(0)}°
                    </div>
                  </div>
                </div>
                <div className="flex justify-between text-xs pt-1 text-[#7dd3fc]">
                  <span>MAX: {algoState.bestVoltage.toFixed(2)}V</span>
                  <span>OPT: {algoState.bestAngle}°</span>
                </div>
                {/* Voltage Bar */}
                <div className="w-full h-2.5 bg-[#0f172a] border border-[#38bdf8]/40 rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-[#38bdf8] transition-all duration-150"
                    style={{
                      width: `${Math.min(
                        100,
                        (physics.measuredVoltage / config.solarPanel.voc) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="h-32 flex items-center justify-center font-mono text-xs text-[#475569]">
                [ DISPLAY OFF — CHECK OLED WIRES IN CIRCUIT LAB ]
              </div>
            )}
          </div>
        </PanelCard>

        {/* Virtual Digital Multimeter */}
        <PanelCard
          title="Virtual Digital Multimeter (True RMS Bench DMM)"
          subtitle="Directly probes the live physics model"
        >
          <div className="space-y-3">
            <div className="bg-[#0b1210] border-2 border-[#242b38] rounded p-4 font-mono">
              <div className="flex justify-between text-[10px] text-[#10b981]/70">
                <span>AUTO RANGE · DC</span>
                <span>{dmmReadout.label}</span>
              </div>
              <div className="flex items-baseline justify-end gap-2 mt-2">
                <span className="text-4xl font-bold tracking-tight text-[#10b981]">
                  {dmmReadout.val}
                </span>
                <span className="text-base text-[#10b981]/80">{dmmReadout.unit}</span>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[
                { id: 'VPANEL', label: 'V Panel' },
                { id: 'VADC', label: 'V ADC' },
                { id: 'CURR', label: 'I (mA)' },
                { id: 'PWR', label: 'P (mW)' },
                { id: 'RES', label: 'R_L (Ω)' },
              ].map((m) => (
                <button
                  key={m.id}
                  onClick={() => setDmmMode(m.id as typeof dmmMode)}
                  className={`py-1.5 text-[10px] font-mono rounded border transition-colors ${
                    dmmMode === m.id
                      ? 'bg-[#10b981]/20 text-[#10b981] border-[#10b981]/50'
                      : 'bg-[#181d26] text-[#8b949e] border-[#242b38] hover:text-[#e6edf3]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </PanelCard>
      </div>

      {/* Virtual ESP32 Serial Monitor */}
      <PanelCard
        title="Virtual ESP32 Serial Monitor (115200 baud)"
        subtitle="Timestamped controller telemetry, tracking events, and hardware warnings"
        rightSlot={
          <div className="flex items-center gap-1.5">
            {(['ALL', 'SCAN', 'WARN', 'SYS'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setLogFilter(f)}
                className={`px-2 py-0.5 text-[10px] font-mono rounded ${
                  logFilter === f
                    ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                    : 'text-[#8b949e] hover:text-[#e6edf3]'
                }`}
              >
                {f}
              </button>
            ))}
            <button
              onClick={clearSerialLogs}
              className="px-2 py-0.5 text-[10px] font-mono text-[#8b949e] hover:text-[#ef4444] border border-[#242b38] rounded"
            >
              Clear
            </button>
          </div>
        }
      >
        <div className="bg-[#080a0d] border border-[#242b38] rounded p-3 h-48 overflow-y-auto font-mono text-[11px] space-y-1">
          {filteredLogs.length === 0 ? (
            <div className="text-[#475569]">No logs matching filter.</div>
          ) : (
            [...filteredLogs].reverse().map((log) => (
              <div key={log.id} className="flex gap-2">
                <span className="text-[#64748b] shrink-0">[{log.time}]</span>
                <span
                  className={`shrink-0 font-semibold ${
                    log.level === 'ERR'
                      ? 'text-[#ef4444]'
                      : log.level === 'WARN'
                      ? 'text-[#fbbf24]'
                      : log.level === 'LOCK'
                      ? 'text-[#10b981]'
                      : log.level === 'SCAN'
                      ? 'text-[#60a5fa]'
                      : 'text-[#94a3b8]'
                  }`}
                >
                  [{log.level}]
                </span>
                <span className="text-[#e6edf3]/90">{log.message}</span>
              </div>
            ))
          )}
        </div>
      </PanelCard>

      {/* Dual Synchronized Telemetry Graphs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PanelCard title="Voltage vs. Time (Live Oscilloscope)">
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1f2735" />
                <XAxis dataKey="t" stroke="#6e7b8e" fontSize={10} />
                <YAxis domain={[0, Math.ceil(config.solarPanel.voc)]} stroke="#6e7b8e" fontSize={10} unit="V" />
                <Tooltip contentStyle={{ backgroundColor: '#12161c', borderColor: '#242b38', fontSize: '11px' }} />
                {algoState.bestVoltage > 0 && (
                  <ReferenceLine y={algoState.bestVoltage} stroke="#10b981" strokeDasharray="3 3" />
                )}
                <Line type="monotone" dataKey="voltage" stroke="#f59e0b" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </PanelCard>

        <PanelCard title="Voltage vs. Angle (Last Sweep Profile)">
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={[...scanHistory].sort((a, b) => a.angle - b.angle)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1f2735" />
                <XAxis dataKey="angle" type="number" domain={[config.servo.minAngle, config.servo.maxAngle]} stroke="#6e7b8e" fontSize={10} unit="°" />
                <YAxis domain={[0, Math.ceil(config.solarPanel.voc)]} stroke="#6e7b8e" fontSize={10} unit="V" />
                <Tooltip contentStyle={{ backgroundColor: '#12161c', borderColor: '#242b38', fontSize: '11px' }} />
                <Line type="monotone" dataKey="voltage" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3, fill: '#fbbf24' }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </PanelCard>
      </div>
    </div>
  );
};

// ============================================================================
// 12. SECTION 8: EXPERIMENT LAB
// ============================================================================

const EXPERIMENT_CATALOG = [
  {
    id: 'exp_optimal',
    title: '1. Panel at Optimal Orientation',
    conditions: 'Sun 90°, 100% irradiance, Panel 90°, R_L=20Ω',
    objective: 'Establish baseline maximum voltage and power at 0° incidence error.',
  },
  {
    id: 'exp_away',
    title: '2. Panel Facing Away from Sunlight',
    conditions: 'Sun 40°, 90% irradiance, Panel 140° (Δ=100°)',
    objective: 'Quantify voltage collapse under severe angular misalignment.',
  },
  {
    id: 'exp_weak',
    title: '3. Weak Sunlight (Low Irradiance)',
    conditions: 'Sun 90°, 20% irradiance (overcast), Panel 90°',
    objective: 'Observe internal resistance rise and loaded voltage drop.',
  },
  {
    id: 'exp_strong',
    title: '4. Strong Direct Sunlight',
    conditions: 'Sun 75°, 100% irradiance, Panel 75°',
    objective: 'Measure peak loaded power P = V²/R under full sun.',
  },
  {
    id: 'exp_changing_sun',
    title: '5. Changing Sunlight Direction',
    conditions: 'Sun shifts to 128° (85%), Tracker starts at 90°',
    objective: 'Verify coarse-to-fine voltage algorithm locates the new sun angle.',
  },
  {
    id: 'exp_load_res',
    title: '6. Load Resistance Comparison',
    conditions: 'Sun 90° (95%), R_L = 10Ω vs 50Ω',
    objective: 'Compare terminal voltage vs delivered power across different loads.',
  },
  {
    id: 'exp_step_size',
    title: '7. Servo Step Size Precision Test',
    conditions: 'Sun 54° (90%), Coarse 10° + Fine 2°',
    objective: 'Demonstrate how 2° fine scanning resolves non-multiple-of-10 angles.',
  },
  {
    id: 'exp_calibration',
    title: '8. Voltage Sensor Calibration Test',
    conditions: 'Sun 90° (90%), +0.25V Offset Injection',
    objective: 'Observe how sensor offset skews ESP32 readings vs true panel voltage.',
  },
];

const ExperimentLabView: React.FC = () => {
  const { experiments, runExperiment, clearExperiments } = useSunseeker();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {EXPERIMENT_CATALOG.map((exp) => {
          const lastRun = experiments.find((r) => r.expId === exp.id);
          return (
            <div
              key={exp.id}
              className="bg-[#12161c] border border-[#242b38] rounded-md p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-[#e6edf3]">
                  {exp.title}
                </h4>
                <div className="text-[10px] font-mono text-[#fbbf24] bg-[#181d26] px-2 py-1 rounded border border-[#242b38]">
                  {exp.conditions}
                </div>
                <p className="text-[11px] text-[#8b949e] leading-relaxed">
                  {exp.objective}
                </p>
              </div>

              <div className="space-y-2">
                {lastRun && (
                  <div className="p-2 bg-[#0b0d10] border border-[#10b981]/30 rounded text-[10px] font-mono">
                    <div className="text-[#10b981] font-semibold">
                      LAST: {lastRun.measuredVoltage.toFixed(2)}V @ {lastRun.measuredAngle}° ({lastRun.calculatedPowerMw}mW)
                    </div>
                  </div>
                )}
                <button
                  onClick={() => runExperiment(exp.id)}
                  className="w-full py-1.5 bg-[#181d26] hover:bg-[#f59e0b] hover:text-[#0b0d10] text-[#e6edf3] border border-[#242b38] text-xs font-semibold rounded flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run Experiment
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Persistent Experiment History & Conclusions */}
      <PanelCard
        title="Recorded Experiment History & Engineering Conclusions"
        subtitle="Saved automatically to localStorage for exhibition reporting"
        rightSlot={
          experiments.length > 0 && (
            <button
              onClick={clearExperiments}
              className="px-2.5 py-1 text-[11px] text-[#ef4444] hover:bg-[#ef4444]/15 border border-[#ef4444]/30 rounded flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" /> Clear History
            </button>
          )
        }
      >
        {experiments.length === 0 ? (
          <div className="text-xs text-[#8b949e] py-6 text-center">
            No experiments executed yet. Select any experiment card above to run a live test.
          </div>
        ) : (
          <div className="space-y-2.5">
            {experiments.map((rec) => (
              <div
                key={rec.id}
                className="p-3 bg-[#181d26] border border-[#242b38] rounded text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#e6edf3]">{rec.title}</span>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-[#fbbf24]">{rec.measuredVoltage.toFixed(2)}V</span>
                    <span className="text-[#10b981]">{rec.calculatedPowerMw}mW</span>
                    <span className="text-[#60a5fa]">{rec.measuredAngle}°</span>
                    <span className="text-[#64748b]">{rec.timestamp}</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-[#8b949e]">
                  Conditions: {rec.initialConditions}
                </div>
                <div className="text-[11px] text-[#e6edf3]/90 bg-[#0b0d10] p-2 rounded border border-[#242b38]">
                  <span className="text-[#10b981] font-semibold">Conclusion: </span>
                  {rec.conclusion}
                </div>
              </div>
            ))}
          </div>
        )}
      </PanelCard>
    </div>
  );
};

// ============================================================================
// 13. SECTION 9: SYSTEM SETTINGS & FUTURE HARDWARE CONNECTIVITY
// ============================================================================

const SystemSettingsView: React.FC = () => {
  const { config, setConfig, resetConfig, clearExperiments, addSerialLog } =
    useSunseeker();
  const [exportMsg, setExportMsg] = useState<string>('');

  const handleExportJson = () => {
    const dataStr = JSON.stringify(config, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sunseeker_lab_config.json';
    a.click();
    URL.revokeObjectURL(url);
    setExportMsg('Configuration exported as sunseeker_lab_config.json');
    addSerialLog('SYS', 'Exported system configuration to JSON.');
    setTimeout(() => setExportMsg(''), 3000);
  };

  return (
    <div className="space-y-4">
      {/* Hardware Connectivity Architecture */}
      <PanelCard
        title="Hardware Connectivity & Data Provider Architecture"
        subtitle="Designed with a pluggable DataProvider so the virtual physics engine can later be swapped for a live ESP32 REST/WebSocket stream"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              onClick={() =>
                setConfig((p) => ({
                  ...p,
                  hardwareLink: { ...p.hardwareLink, mode: 'SIMULATION' },
                }))
              }
              className={`p-3.5 rounded border text-left transition-colors ${
                config.hardwareLink.mode === 'SIMULATION'
                  ? 'bg-[#10b981]/15 border-[#10b981] text-[#e6edf3]'
                  : 'bg-[#181d26] border-[#242b38] text-[#8b949e]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold font-mono">SIMULATION MODE</span>
                <span className="px-2 py-0.5 text-[10px] font-mono bg-[#10b981]/20 text-[#10b981] rounded">
                  ACTIVE
                </span>
              </div>
              <p className="text-[11px] text-[#8b949e] mt-1">
                Runs the local deterministic solar-voltage physics model and virtual ESP32
                tracking state machine in real time.
              </p>
            </button>

            <button
              onClick={() =>
                setConfig((p) => ({
                  ...p,
                  hardwareLink: { ...p.hardwareLink, mode: 'HARDWARE_FUTURE' },
                }))
              }
              className={`p-3.5 rounded border text-left transition-colors ${
                config.hardwareLink.mode === 'HARDWARE_FUTURE'
                  ? 'bg-[#3b82f6]/15 border-[#3b82f6] text-[#e6edf3]'
                  : 'bg-[#181d26] border-[#242b38] text-[#8b949e]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold font-mono">PHYSICAL ESP32 MODE</span>
                <span className="px-2 py-0.5 text-[10px] font-mono bg-[#3b82f6]/20 text-[#60a5fa] rounded">
                  FUTURE FEATURE
                </span>
              </div>
              <p className="text-[11px] text-[#8b949e] mt-1">
                Architecture stub for connecting to a physical ESP32 DevKit V1 over Wi-Fi
                REST/WebSocket. No physical device is currently paired.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0b0d10] p-3.5 rounded border border-[#242b38]">
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">
                ESP32 IP Address
              </label>
              <input
                type="text"
                value={config.hardwareLink.esp32Ip}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    hardwareLink: { ...p.hardwareLink, esp32Ip: e.target.value },
                  }))
                }
                className="w-full bg-[#12161c] border border-[#242b38] rounded px-2.5 py-1.5 font-mono text-[#e6edf3]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">
                Telemetry Endpoint
              </label>
              <input
                type="text"
                value={config.hardwareLink.endpoint}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    hardwareLink: { ...p.hardwareLink, endpoint: e.target.value },
                  }))
                }
                className="w-full bg-[#12161c] border border-[#242b38] rounded px-2.5 py-1.5 font-mono text-[#e6edf3]"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className="px-3 py-1.5 rounded border border-[#242b38] bg-[#181d26] font-mono text-[11px] flex items-center justify-between">
                <span className="text-[#8b949e]">STATUS:</span>
                <span
                  className={
                    config.hardwareLink.mode === 'SIMULATION'
                      ? 'text-[#10b981]'
                      : 'text-[#fbbf24]'
                  }
                >
                  {config.hardwareLink.mode === 'SIMULATION'
                    ? 'VIRTUAL_SIM_ACTIVE'
                    : 'DISCONNECTED (FUTURE)'}
                </span>
              </div>
            </div>
          </div>

          {config.hardwareLink.mode === 'HARDWARE_FUTURE' && (
            <div className="p-3 bg-[#3b82f6]/10 border border-[#3b82f6]/35 rounded text-[11px] text-[#e6edf3]/90">
              <strong>Note:</strong> Physical ESP32 bridge mode is a clearly labeled future
              integration point. When your ESP32 firmware exposes{' '}
              <span className="font-mono text-[#60a5fa]">
                http://{config.hardwareLink.esp32Ip}
                {config.hardwareLink.endpoint}
              </span>
              , the telemetry provider can stream real ADC &amp; servo angle frames directly into
              this dashboard. Simulation remains active in the background.
            </div>
          )}
        </div>
      </PanelCard>

      {/* UI Preferences & Storage Management */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PanelCard title="Interface Preferences">
          <div className="space-y-3 text-xs">
            <label className="flex items-center justify-between p-2.5 bg-[#181d26] border border-[#242b38] rounded cursor-pointer">
              <span className="text-[#e6edf3]">Show Technical CAD Grid on Canvases</span>
              <input
                type="checkbox"
                checked={config.ui.showGrid}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    ui: { ...p.ui, showGrid: e.target.checked },
                  }))
                }
                className="accent-[#f59e0b]"
              />
            </label>
            <label className="flex items-center justify-between p-2.5 bg-[#181d26] border border-[#242b38] rounded cursor-pointer">
              <span className="text-[#e6edf3]">Slow-Motion Algorithm Stepping</span>
              <input
                type="checkbox"
                checked={config.ui.slowMotion}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    ui: { ...p.ui, slowMotion: e.target.checked },
                  }))
                }
                className="accent-[#f59e0b]"
              />
            </label>
          </div>
        </PanelCard>

        <PanelCard title="Configuration & LocalStorage">
          <div className="space-y-2.5 text-xs">
            <button
              onClick={handleExportJson}
              className="w-full py-2 px-3 bg-[#181d26] hover:bg-[#242b38] text-[#e6edf3] border border-[#242b38] rounded flex items-center justify-center gap-2 font-medium"
            >
              <Download className="w-3.5 h-3.5 text-[#3b82f6]" />
              Export Configuration JSON
            </button>
            <button
              onClick={() => {
                resetConfig();
                clearExperiments();
                try {
                  localStorage.removeItem(STORAGE_KEY_CONFIG);
                  localStorage.removeItem(STORAGE_KEY_EXPERIMENTS);
                } catch {
                  // ignore
                }
                setExportMsg('All localStorage settings & experiment history reset.');
                setTimeout(() => setExportMsg(''), 3000);
              }}
              className="w-full py-2 px-3 bg-[#ef4444]/15 hover:bg-[#ef4444]/25 text-[#ef4444] border border-[#ef4444]/35 rounded flex items-center justify-center gap-2 font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset All Saved Data
            </button>
            {exportMsg && (
              <div className="text-[11px] font-mono text-[#10b981] text-center pt-1">
                {exportMsg}
              </div>
            )}
          </div>
        </PanelCard>
      </div>
    </div>
  );
};

// ============================================================================
// 14. MAIN APPLICATION SHELL (SIDEBAR + TOP TELEMETRY BAR + ROUTER)
// ============================================================================

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <Compass className="w-4 h-4" /> },
  { id: 'simulator', label: 'Virtual Simulator', icon: <Sun className="w-4 h-4" /> },
  { id: 'circuit', label: 'Circuit Lab', icon: <CircuitBoard className="w-4 h-4" /> },
  { id: 'guide', label: 'Connection Guide', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'config', label: 'Component Config', icon: <Sliders className="w-4 h-4" /> },
  { id: 'algorithm', label: 'Tracking Algorithm', icon: <GitBranch className="w-4 h-4" /> },
  { id: 'instruments', label: 'Virtual Instruments', icon: <Gauge className="w-4 h-4" /> },
  { id: 'experiments', label: 'Experiment Lab', icon: <FlaskConical className="w-4 h-4" /> },
  { id: 'settings', label: 'System Settings', icon: <Settings className="w-4 h-4" /> },
];

const SunseekerShell: React.FC = () => {
  const {
    activeSection,
    setActiveSection,
    panelAngle,
    physics,
    algoState,
    drcIssues,
    config,
  } = useSunseeker();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const criticalCount = drcIssues.filter((i) => i.severity === 'CRITICAL').length;
  const warningCount = drcIssues.length;

  const currentNav = NAV_ITEMS.find((n) => n.id === activeSection) || NAV_ITEMS[0];

  const renderView = () => {
    switch (activeSection) {
      case 'overview':
        return <OverviewView />;
      case 'simulator':
        return <VirtualSimulatorView />;
      case 'circuit':
        return <CircuitLabView />;
      case 'guide':
        return <ConnectionGuideView />;
      case 'config':
        return <ComponentConfigView />;
      case 'algorithm':
        return <TrackingAlgorithmView />;
      case 'instruments':
        return <VirtualInstrumentsView />;
      case 'experiments':
        return <ExperimentLabView />;
      case 'settings':
        return <SystemSettingsView />;
      default:
        return <OverviewView />;
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0d10] text-[#e6edf3] flex font-sans antialiased selection:bg-[#f59e0b]/30">
      {/* Desktop Persistent Sidebar */}
      <aside
        className={`hidden md:flex flex-col border-r border-[#242b38] bg-[#10141a] transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div className="h-14 px-3.5 border-b border-[#242b38] flex items-center justify-between">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2 overflow-hidden">
              <div className="w-6 h-6 rounded bg-[#f59e0b] text-[#0b0d10] flex items-center justify-center shrink-0">
                <Sun className="w-4 h-4" />
              </div>
              <div className="leading-tight truncate">
                <div className="text-xs font-bold tracking-wider text-[#e6edf3]">
                  SUNSEEKER
                </div>
                <div className="text-[9px] font-mono text-[#8b949e]">
                  VIRTUAL LAB v1.0
                </div>
              </div>
            </div>
          )}
          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 text-[#8b949e] hover:text-[#e6edf3] rounded hover:bg-[#181d26]"
            aria-label="Toggle Sidebar"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveSection(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#f59e0b]/15 text-[#fbbf24] border border-[#f59e0b]/35'
                    : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#181d26] border border-transparent'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {!sidebarCollapsed && (
          <div className="p-3 border-t border-[#242b38] text-[10px] font-mono text-[#64748b]">
            ESP32-WROOM-32 · 6V PV
            <br />
            NO LDR · VOLTAGE FEEDBACK
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#10141a] border-r border-[#242b38] flex flex-col z-10">
            <div className="h-14 px-4 border-b border-[#242b38] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sun className="w-4 h-4 text-[#fbbf24]" />
                <span className="text-xs font-bold tracking-wider">SUNSEEKER LAB</span>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#8b949e]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded text-xs font-medium ${
                    activeSection === item.id
                      ? 'bg-[#f59e0b]/15 text-[#fbbf24] border border-[#f59e0b]/35'
                      : 'text-[#8b949e] hover:text-[#e6edf3]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Live Telemetry Bar */}
        <header className="h-14 border-b border-[#242b38] bg-[#10141a] px-4 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 text-[#8b949e] hover:text-[#e6edf3] rounded border border-[#242b38]"
              aria-label="Open Navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h2 className="text-sm font-semibold text-[#e6edf3] truncate">
              {currentNav.label}
            </h2>
          </div>

          {/* Synchronized Live Telemetry Strip */}
          <div className="flex items-center gap-2 sm:gap-3 font-mono text-[11px] overflow-x-auto">
            <div className="hidden sm:flex items-center gap-1.5 px-2 py-1 bg-[#181d26] border border-[#242b38] rounded">
              <span className="text-[#8b949e]">ANG</span>
              <span className="text-[#e6edf3] font-semibold">
                {panelAngle.toFixed(0)}°
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-2 py-1 bg-[#181d26] border border-[#242b38] rounded">
              <span className="text-[#8b949e]">V</span>
              <span className="text-[#fbbf24] font-semibold">
                {physics.measuredVoltage.toFixed(2)}V
              </span>
            </div>
            <div className="hidden lg:flex items-center gap-1.5 px-2 py-1 bg-[#181d26] border border-[#242b38] rounded">
              <span className="text-[#8b949e]">P</span>
              <span className="text-[#10b981] font-semibold">
                {(physics.powerW * 1000).toFixed(0)}mW
              </span>
            </div>
            <div className="hidden md:flex items-center gap-1.5 px-2 py-1 bg-[#181d26] border border-[#242b38] rounded">
              <span className="text-[#60a5fa]">{algoState.phase}</span>
            </div>

            <button
              onClick={() => setActiveSection('circuit')}
              className={`flex items-center gap-1 px-2 py-1 rounded border ${
                criticalCount > 0
                  ? 'bg-[#ef4444]/15 text-[#ef4444] border-[#ef4444]/40'
                  : warningCount > 0
                  ? 'bg-[#f59e0b]/15 text-[#fbbf24] border-[#f59e0b]/40'
                  : 'bg-[#10b981]/15 text-[#10b981] border-[#10b981]/30'
              }`}
              title="Electrical DRC Status"
            >
              <AlertTriangle className="w-3 h-3" />
              <span>{warningCount}</span>
            </button>

            <span className="hidden xl:inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181d26] border border-[#242b38] text-[10px] text-[#10b981]">
              <Radio className="w-3 h-3" />
              {config.hardwareLink.mode === 'SIMULATION' ? 'SIM MODE' : 'HW STUB'}
            </span>
          </div>
        </header>

        {/* Active View Container */}
        <main className="flex-1 p-4 sm:p-5 max-w-[1600px] w-full mx-auto">
          {renderView()}
        </main>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <SunseekerProvider>
      <SunseekerShell />
    </SunseekerProvider>
  );
}