export function quote(price: bigint, amount: number, maxBatch: number,
  total: bigint, maximum: bigint, funds: bigint) {
  const value = price * BigInt(amount);
  const hasEnoughFunds = funds >= value;
  const isSoldOut = total >= maximum;
  const valid = amount >= 1 && amount <= maxBatch && total + BigInt(amount) <= maximum;
  return { value, hasEnoughFunds, isSoldOut, valid };
}
