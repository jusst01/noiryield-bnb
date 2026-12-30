export const ONECLICK_ASSETS = {
  ZEC: 'nep141:zec.omft.near',
  BNB: 'nep141:bnb.omdep.near',
} as const;

export type OneClickDirection = 'ZEC_TO_BNB' | 'BNB_TO_ZEC';

export interface OneClickQuoteInput {
  direction: OneClickDirection;
  /** Positive integer string in origin asset atomic units (zatoshis for ZEC, wei for BNB). */
  amount: string;
  recipient: string;
  refundTo: string;
  dry?: boolean;
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  slippageToleranceBps?: number;
  deadlineIso?: string;
  originAsset?: string;
  destinationAsset?: string;
}

const POSITIVE_INT_RE = /^[1-9]\d*$/;
const DEFAULT_DEADLINE_MS = 30 * 60 * 1000;

export function buildOneClickQuoteRequest(
  input: OneClickQuoteInput,
): Record<string, unknown> {
  const {
    direction,
    amount,
    recipient,
    refundTo,
    dry = true,
    swapType = 'EXACT_INPUT',
    slippageToleranceBps = 100,
    deadlineIso,
    originAsset: customOriginAsset,
    destinationAsset,
  } = input;

  if (!POSITIVE_INT_RE.test(amount)) {
    throw new Error(`Invalid 1Click atomic amount "${amount}": expected positive integer string`);
  }
  if (!recipient.trim()) {
    throw new Error('1Click recipient is required');
  }
  if (!refundTo.trim()) {
    throw new Error('1Click refundTo is required');
  }
  if (
    !Number.isInteger(slippageToleranceBps) ||
    slippageToleranceBps < 0 ||
    slippageToleranceBps > 10_000
  ) {
    throw new Error('slippageToleranceBps must be an integer between 0 and 10000');
  }

  const originAsset =
    customOriginAsset ??
    (direction === 'ZEC_TO_BNB' ? ONECLICK_ASSETS.ZEC : ONECLICK_ASSETS.BNB);
  const resolvedDestinationAsset =
    destinationAsset ??
    (direction === 'ZEC_TO_BNB' ? ONECLICK_ASSETS.BNB : ONECLICK_ASSETS.ZEC);

  return {
    dry,
    swapType,
    slippageTolerance: slippageToleranceBps,
    originAsset,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: resolvedDestinationAsset,
    amount,
    refundTo,
    refundType: 'ORIGIN_CHAIN',
    recipient,
    recipientType: 'DESTINATION_CHAIN',
    deadline: deadlineIso ?? new Date(Date.now() + DEFAULT_DEADLINE_MS).toISOString(),
  };
}
