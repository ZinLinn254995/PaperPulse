import type {
  ComparisonOperator,
  ConditionGroup,
  IndicatorSpec,
  IndicatorType,
  MarketRegimeId,
  Operand,
  StrategyCondition,
  StrategyConfig,
  Timeframe,
} from '../types/trading';
import { DEFAULT_SYMBOLS } from './marketApi';

const VALID_SYMBOLS = new Set<string>(DEFAULT_SYMBOLS.map((s) => s.symbol));
const VALID_SOURCES = new Set<NonNullable<IndicatorSpec['source']>>([
  'close',
  'open',
  'high',
  'low',
  'hl2',
  'hlc3',
]);

const BUILTIN_OPERANDS = new Set([
  'close',
  'open',
  'high',
  'low',
  'volume',
  'prev_close',
  'candle_change_pct',
]);

const VALID_INDICATOR_TYPES = new Set<IndicatorType>([
  'EMA',
  'SMA',
  'RSI',
  'MACD',
  'BB',
  'ATR',
  'STOCH',
  'VWAP',
  'DONCHIAN',
  'VOL_SMA',
]);

const MULTI_OUTPUT_FIELDS: Partial<Record<IndicatorType, string[]>> = {
  MACD: ['macd', 'signal', 'histogram'],
  BB: ['upper', 'middle', 'lower'],
  STOCH: ['k', 'd'],
  DONCHIAN: ['upper', 'middle', 'lower'],
};

const VALID_OPERATORS = new Set<ComparisonOperator>([
  '>',
  '<',
  '>=',
  '<=',
  '==',
  'crosses_above',
  'crosses_below',
]);

const VALID_TIMEFRAMES = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h', '1d']);

const CANONICAL_REGIMES: readonly MarketRegimeId[] = [
  'bull_trend',
  'bear_trend',
  'ranging',
  'high_vol',
];
const VALID_REGIMES = new Set<MarketRegimeId>(CANONICAL_REGIMES);

export interface ParseStrategyResult {
  ok: boolean;
  strategy?: StrategyConfig;
  formattedJson?: string;
  errors: string[];
}

/**
 * Extracts a JSON object string from raw text (supports Markdown ```json fences or prose around JSON).
 */
export function extractJsonString(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // 1. Check for markdown ```json ... ``` or ``` ... ``` code blocks
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/i;
  const fenceMatch = trimmed.match(fenceRegex);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }

  // 2. Otherwise slice from first '{' to last '}'
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1).trim();
  }

  return trimmed;
}

function validateOperand(
  operand: unknown,
  declaredMap: Map<string, IndicatorType>,
  path: string,
  errors: string[]
): Operand | null {
  if (typeof operand === 'number') {
    if (!Number.isFinite(operand)) {
      errors.push(`${path}: numeric operand must be a finite number.`);
      return null;
    }
    return operand;
  }

  if (typeof operand === 'string') {
    const clean = operand.trim();
    if (!clean) {
      errors.push(`${path}: operand cannot be empty.`);
      return null;
    }
    if (BUILTIN_OPERANDS.has(clean)) {
      return clean;
    }

    const [baseId, subField] = clean.split('.');
    const indType = declaredMap.get(baseId);
    if (!indType) {
      errors.push(
        `${path}: "${clean}" is not a built-in field or declared indicator id. Declare "${baseId}" in "indicators".`
      );
      return null;
    }

    const multiFields = MULTI_OUTPUT_FIELDS[indType];
    if (multiFields) {
      if (!subField || !multiFields.includes(subField)) {
        errors.push(
          `${path}: "${baseId}" (${indType}) requires one of: ${multiFields.map((f) => `${baseId}.${f}`).join(', ')}.`
        );
        return null;
      }
    } else if (subField) {
      errors.push(`${path}: "${baseId}" (${indType}) is single-value; use "${baseId}" without ".${subField}".`);
      return null;
    }

    return clean;
  }

  errors.push(`${path}: operand must be a string reference or number.`);
  return null;
}

function validateConditionGroup(
  rawGroup: unknown,
  declaredMap: Map<string, IndicatorType>,
  groupName: string,
  errors: string[]
): ConditionGroup | undefined {
  if (!rawGroup || typeof rawGroup !== 'object') {
    errors.push(`"${groupName}" must be an object with "logic" and "conditions".`);
    return undefined;
  }
  const obj = rawGroup as Record<string, unknown>;
  const logicRaw = String(obj.logic ?? 'AND').toUpperCase();
  if (logicRaw !== 'AND' && logicRaw !== 'OR') {
    errors.push(`"${groupName}.logic" must be "AND" or "OR".`);
  }
  if (!Array.isArray(obj.conditions) || obj.conditions.length === 0) {
    errors.push(`"${groupName}.conditions" must be a non-empty array.`);
    return undefined;
  }

  const parsedConditions: StrategyCondition[] = [];
  obj.conditions.forEach((cond, idx) => {
    const condPath = `${groupName}.conditions[${idx}]`;
    if (!cond || typeof cond !== 'object') {
      errors.push(`${condPath} must be an object.`);
      return;
    }
    const c = cond as Record<string, unknown>;
    const left = validateOperand(c.left, declaredMap, `${condPath}.left`, errors);
    const right = validateOperand(c.right, declaredMap, `${condPath}.right`, errors);
    const op = String(c.operator ?? '') as ComparisonOperator;
    if (!VALID_OPERATORS.has(op)) {
      errors.push(
        `${condPath}.operator "${op}" is invalid. Use one of: >, <, >=, <=, ==, crosses_above, crosses_below.`
      );
      return;
    }
    if (left !== null && right !== null) {
      parsedConditions.push({ left, operator: op, right });
    }
  });

  return {
    logic: logicRaw === 'OR' ? 'OR' : 'AND',
    conditions: parsedConditions,
  };
}

export function parseAndValidateStrategy(rawInput: string): ParseStrategyResult {
  const errors: string[] = [];
  const extracted = extractJsonString(rawInput);

  if (!extracted) {
    return { ok: false, errors: ['Paste a Strategy JSON block to validate.'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extracted);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return {
      ok: false,
      errors: [`JSON parse error: ${msg}. Make sure there are no trailing commas or comments.`],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['Root value must be a JSON object.'] };
  }

  const root = parsed as Record<string, unknown>;

  const name = typeof root.name === 'string' && root.name.trim() ? root.name.trim() : '';
  if (!name) {
    errors.push('Missing required field "name" (string).');
  }

  const sideRaw = String(root.side ?? 'long').toLowerCase();
  if (sideRaw !== 'long' && sideRaw !== 'short') {
    errors.push('"side" must be "long" or "short".');
  }

  // Validate indicators
  const indicators: IndicatorSpec[] = [];
  const declaredMap = new Map<string, IndicatorType>();

  if (root.indicators !== undefined) {
    if (!Array.isArray(root.indicators)) {
      errors.push('"indicators" must be an array.');
    } else {
      root.indicators.forEach((item, idx) => {
        if (!item || typeof item !== 'object') {
          errors.push(`indicators[${idx}] must be an object.`);
          return;
        }
        const ind = item as Record<string, unknown>;
        const id = typeof ind.id === 'string' ? ind.id.trim() : '';
        const type = String(ind.type ?? '').toUpperCase() as IndicatorType;

        if (!id || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(id)) {
          errors.push(`indicators[${idx}].id must be a valid identifier (letters, digits, underscore).`);
          return;
        }
        if (BUILTIN_OPERANDS.has(id)) {
          errors.push(`indicators[${idx}].id "${id}" conflicts with a built-in price field.`);
          return;
        }
        if (declaredMap.has(id)) {
          errors.push(`Duplicate indicator id "${id}".`);
          return;
        }
        if (!VALID_INDICATOR_TYPES.has(type)) {
          errors.push(
            `indicators[${idx}].type "${type}" is unsupported. Allowed: ${Array.from(VALID_INDICATOR_TYPES).join(', ')}.`
          );
          return;
        }

        const spec: IndicatorSpec = { id, type };
        if (ind.period !== undefined) {
          spec.period = Math.max(2, Math.min(300, Math.round(Number(ind.period) || 14)));
        }
        if (ind.fast !== undefined) {
          spec.fast = Math.max(2, Math.min(100, Math.round(Number(ind.fast) || 12)));
        }
        if (ind.slow !== undefined) {
          spec.slow = Math.max(3, Math.min(200, Math.round(Number(ind.slow) || 26)));
        }
        if (type === 'MACD') {
          const f = spec.fast ?? 12;
          const s = spec.slow ?? 26;
          if (s <= f) {
            spec.fast = Math.min(f, 199);
            spec.slow = Math.min(200, spec.fast + 1);
          }
        }
        if (ind.signal !== undefined) {
          spec.signal = Math.max(2, Math.min(100, Math.round(Number(ind.signal) || 9)));
        }
        if (ind.stdDev !== undefined) spec.stdDev = Math.max(0.5, Math.min(5, Number(ind.stdDev) || 2));
        if (ind.kPeriod !== undefined) {
          spec.kPeriod = Math.max(2, Math.min(100, Math.round(Number(ind.kPeriod) || 14)));
        }
        if (ind.dPeriod !== undefined) {
          spec.dPeriod = Math.max(2, Math.min(50, Math.round(Number(ind.dPeriod) || 3)));
        }
        if (typeof ind.source === 'string') {
          const cleanSrc = ind.source.trim().toLowerCase() as NonNullable<IndicatorSpec['source']>;
          if (VALID_SOURCES.has(cleanSrc)) {
            spec.source = cleanSrc;
          }
        }

        declaredMap.set(id, type);
        indicators.push(spec);
      });
    }
  }

  // Validate entry & exit
  const entry = validateConditionGroup(root.entry, declaredMap, 'entry', errors);
  const exit =
    root.exit !== undefined && root.exit !== null
      ? validateConditionGroup(root.exit, declaredMap, 'exit', errors)
      : undefined;

  // Validate risk settings
  const rawRisk = (root.risk && typeof root.risk === 'object' ? root.risk : {}) as Record<string, unknown>;
  const positionSizePct = Math.min(100, Math.max(1, Number(rawRisk.positionSizePct ?? 95) || 95));
  const stopLossPct =
    rawRisk.stopLossPct !== undefined && Number(rawRisk.stopLossPct) > 0
      ? Math.min(50, Number(rawRisk.stopLossPct))
      : undefined;
  const takeProfitPct =
    rawRisk.takeProfitPct !== undefined && Number(rawRisk.takeProfitPct) > 0
      ? Math.min(500, Number(rawRisk.takeProfitPct))
      : undefined;
  const trailingStopPct =
    rawRisk.trailingStopPct !== undefined && Number(rawRisk.trailingStopPct) > 0
      ? Math.min(50, Number(rawRisk.trailingStopPct))
      : undefined;
  const cooldownCandles =
    rawRisk.cooldownCandles !== undefined && Number(rawRisk.cooldownCandles) >= 0
      ? Math.min(100, Math.floor(Number(rawRisk.cooldownCandles)))
      : 0;

  if (!exit && !stopLossPct && !takeProfitPct && !trailingStopPct) {
    errors.push('Provide either an "exit" condition group or Stop Loss / Take Profit / Trailing Stop in "risk".');
  }

  const tfRaw =
    typeof root.timeframe === 'string' ? (root.timeframe.trim().toLowerCase() as Timeframe) : undefined;
  const timeframe = tfRaw && VALID_TIMEFRAMES.has(tfRaw) ? tfRaw : undefined;
  const rawSymbol =
    typeof root.symbol === 'string' && root.symbol.trim()
      ? root.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
      : undefined;
  const symbol = rawSymbol && VALID_SYMBOLS.has(rawSymbol) ? rawSymbol : undefined;

  let allowedRegimes: MarketRegimeId[] | undefined;
  if (root.allowedRegimes !== undefined && root.allowedRegimes !== null) {
    if (!Array.isArray(root.allowedRegimes)) {
      errors.push('"allowedRegimes" must be an array of regime IDs (e.g. ["bull_trend", "ranging"]).');
    } else if (root.allowedRegimes.length === 0) {
      errors.push('"allowedRegimes" must contain at least one regime or be omitted to allow all regimes.');
    } else {
      const picked = new Set<MarketRegimeId>();
      root.allowedRegimes.forEach((item, idx) => {
        const clean = typeof item === 'string' ? (item.trim().toLowerCase() as MarketRegimeId) : ('' as MarketRegimeId);
        if (!VALID_REGIMES.has(clean)) {
          errors.push(
            `allowedRegimes[${idx}] "${String(item)}" is invalid. Allowed: ${CANONICAL_REGIMES.join(', ')}.`
          );
          return;
        }
        picked.add(clean);
      });
      if (picked.size > 0 && picked.size < CANONICAL_REGIMES.length) {
        allowedRegimes = CANONICAL_REGIMES.filter((id) => picked.has(id));
      }
    }
  }

  if (errors.length > 0 || !entry) {
    return { ok: false, errors };
  }

  const strategy: StrategyConfig = {
    name,
    description: typeof root.description === 'string' ? root.description.trim() : undefined,
    symbol,
    timeframe,
    side: sideRaw === 'short' ? 'short' : 'long',
    ...(allowedRegimes ? { allowedRegimes } : {}),
    indicators,
    entry,
    exit,
    risk: {
      positionSizePct,
      ...(stopLossPct !== undefined ? { stopLossPct } : {}),
      ...(takeProfitPct !== undefined ? { takeProfitPct } : {}),
      ...(trailingStopPct !== undefined ? { trailingStopPct } : {}),
      ...(cooldownCandles > 0 ? { cooldownCandles } : {}),
    },
  };

  return {
    ok: true,
    strategy,
    formattedJson: JSON.stringify(strategy, null, 2),
    errors: [],
  };
}

export function formatConditionHuman(cond: StrategyCondition): string {
  const opMap: Record<ComparisonOperator, string> = {
    '>': '>',
    '<': '<',
    '>=': '>=',
    '<=': '<=',
    '==': '=',
    crosses_above: 'crosses above',
    crosses_below: 'crosses below',
  };
  return `${cond.left} ${opMap[cond.operator]} ${cond.right}`;
}

/**
 * Canonical structural fingerprint of a strategy's trading logic, parameters, risk,
 * regime guard, symbol, and timeframe so distinct variations with similar names never collide.
 */
export function getStrategyFingerprint(strategy: StrategyConfig): string {
  const sortedRegimes =
    strategy.allowedRegimes && strategy.allowedRegimes.length > 0
      ? [...strategy.allowedRegimes].sort()
      : null;

  return JSON.stringify({
    symbol: (strategy.symbol ?? '').trim().toUpperCase(),
    timeframe: (strategy.timeframe ?? '').trim().toLowerCase(),
    side: strategy.side,
    allowedRegimes: sortedRegimes,
    indicators: strategy.indicators,
    entry: strategy.entry,
    exit: strategy.exit ?? null,
    risk: strategy.risk,
  });
}
