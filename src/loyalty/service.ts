import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { loyaltyAccounts, loyaltyLedger } from "@/db/schema";

export class LoyaltyNotFoundError extends Error {
  constructor(message = "Loyalty account not found.") {
    super(message);
    this.name = "LoyaltyNotFoundError";
  }
}

export class LoyaltyInsufficientPointsError extends Error {
  constructor(message = "Insufficient loyalty points.") {
    super(message);
    this.name = "LoyaltyInsufficientPointsError";
  }
}

export class LoyaltyValidationError extends Error {
  constructor(message = "Invalid loyalty operation.") {
    super(message);
    this.name = "LoyaltyValidationError";
  }
}

export interface LoyaltyAccount {
  id: string;
  tenantId: string;
  customerId: string;
  pointsBalance: number;
  totalEarned: number;
  totalRedeemed: number;
  totalExpired: number;
  enrolledAt: Date;
  lastActivityAt: Date | null;
  active: boolean;
}

export interface LoyaltyTransaction {
  id: string;
  type: string;
  points: number;
  balanceAfter: number;
  description: string;
  saleId: string | null;
  createdAt: Date;
}

function pointsNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new LoyaltyValidationError("Loyalty point balance exceeds supported range.");
  }
  return result;
}

/**
 * Get or create loyalty account for a customer
 */
export async function getOrCreateLoyaltyAccount(
  db: Db,
  tenantId: string,
  customerId: string
): Promise<LoyaltyAccount> {
  // Check if account exists
  const [existing] = await db
    .select()
    .from(loyaltyAccounts)
    .where(sql`${loyaltyAccounts.tenantId} = ${tenantId} AND ${loyaltyAccounts.customerId} = ${customerId}`)
    .limit(1);

  if (existing) {
    return existing as unknown as LoyaltyAccount;
  }

  // Create new account
  const [created] = await db
    .insert(loyaltyAccounts)
    .values({
      tenantId,
      customerId,
      pointsBalance: BigInt(0),
      totalEarned: BigInt(0),
      totalRedeemed: BigInt(0),
      totalExpired: BigInt(0),
      enrolledAt: new Date(),
      active: true,
    })
    .returning();

  return created as unknown as LoyaltyAccount;
}

/**
 * Earn points for a purchase
 */
export async function earnPoints(
  db: Db,
  tenantId: string,
  customerId: string,
  saleId: string,
  amount: string, // purchase amount in currency
  pointsPerCurrencyUnit: number = 1,
  _currencyScale: number = 2,
  idempotencyKey?: string
): Promise<{ pointsEarned: number; newBalance: number }> {
  const account = await getOrCreateLoyaltyAccount(db, tenantId, customerId);
  
  // Calculate points (simplified - 1 point per currency unit)
  const pointsEarned = Math.floor(parseFloat(amount) * pointsPerCurrencyUnit);
  
  if (pointsEarned <= 0) {
    return { pointsEarned: 0, newBalance: account.pointsBalance };
  }
  
  const newBalance = account.pointsBalance + pointsEarned;
  
  // Create ledger entry
  await db.insert(loyaltyLedger).values({
    tenantId,
    accountId: account.id,
    customerId,
    type: "earn",
    points: BigInt(pointsEarned),
    balanceAfter: BigInt(newBalance),
    description: `Points earned from purchase`,
    saleId,
    idempotencyKey: idempotencyKey ?? null,
    createdAt: new Date(),
  });
  
  // Update account balance
  await db
    .update(loyaltyAccounts)
    .set({
      pointsBalance: BigInt(newBalance),
      totalEarned: BigInt(account.totalEarned + pointsEarned),
      lastActivityAt: new Date(),
    })
    .where(sql`${loyaltyAccounts.id} = ${account.id}`);
  
  return { pointsEarned, newBalance };
}

/**
 * Redeem points for purchase
 */
export async function redeemPoints(
  db: Db,
  tenantId: string,
  customerId: string,
  saleId: string,
  pointsToRedeem: number,
  currencyScale: number = 2,
  idempotencyKey?: string
): Promise<{ pointsRedeemed: number; newBalance: number; redemptionAmount: string }> {
  const account = await getOrCreateLoyaltyAccount(db, tenantId, customerId);
  
  if (account.pointsBalance < pointsToRedeem) {
    throw new LoyaltyInsufficientPointsError();
  }
  
  if (pointsToRedeem <= 0) {
    throw new LoyaltyValidationError("Points to redeem must be positive");
  }
  
  const newBalance = account.pointsBalance - pointsToRedeem;
  // 1 point = 0.01 currency units (simplified)
  const redemptionAmount = (pointsToRedeem * 0.01).toFixed(currencyScale);
  
  // Create ledger entry
  await db.insert(loyaltyLedger).values({
    tenantId,
    accountId: account.id,
    customerId,
    type: "redeem",
    points: BigInt(-pointsToRedeem),
    balanceAfter: BigInt(newBalance),
    description: `Points redeemed for purchase`,
    saleId,
    idempotencyKey: idempotencyKey ?? null,
    createdAt: new Date(),
  });
  
  // Update account balance
  await db
    .update(loyaltyAccounts)
    .set({
      pointsBalance: BigInt(newBalance),
      totalRedeemed: BigInt(account.totalRedeemed + pointsToRedeem),
      lastActivityAt: new Date(),
    })
    .where(sql`${loyaltyAccounts.id} = ${account.id}`);
  
  return { pointsRedeemed: pointsToRedeem, newBalance, redemptionAmount };
}

/**
 * Get loyalty account balance and history
 */
export async function getLoyaltyAccount(
  db: Db,
  tenantId: string,
  customerId: string
): Promise<{ account: LoyaltyAccount; recentTransactions: LoyaltyTransaction[] } | null> {
  const [account] = await db
    .select()
    .from(loyaltyAccounts)
    .where(sql`${loyaltyAccounts.tenantId} = ${tenantId} AND ${loyaltyAccounts.customerId} = ${customerId}`)
    .limit(1);

  if (!account) {
    return null;
  }

  const transactions = await db
    .select()
    .from(loyaltyLedger)
    .where(sql`${loyaltyLedger.tenantId} = ${tenantId} AND ${loyaltyLedger.accountId} = ${account.id}`)
    .orderBy(sql`${loyaltyLedger.createdAt} DESC`)
    .limit(10);

  return {
    account: account as unknown as LoyaltyAccount,
    recentTransactions: transactions.map(t => ({
      id: t.id,
      type: t.type,
      points: pointsNumber(t.points),
      balanceAfter: pointsNumber(t.balanceAfter),
      description: t.description,
      saleId: t.saleId,
      createdAt: t.createdAt,
    })),
  };
}

/**
 * Reverse loyalty points (for returns/refunds)
 */
export async function reverseLoyaltyPoints(
  db: Db,
  tenantId: string,
  customerId: string,
  saleId: string,
  pointsToReverse: number,
  reason: string
): Promise<{ pointsReversed: number; newBalance: number }> {
  const account = await getOrCreateLoyaltyAccount(db, tenantId, customerId);
  
  const newBalance = account.pointsBalance + pointsToReverse; // Reverse redemption (add back) or reverse earning (subtract)
  
  await db.insert(loyaltyLedger).values({
    tenantId,
    accountId: account.id,
    customerId,
    type: "reversal",
    points: BigInt(pointsToReverse),
    balanceAfter: BigInt(newBalance),
    description: reason,
    saleId,
    createdAt: new Date(),
  });
  
  await db
    .update(loyaltyAccounts)
    .set({
      pointsBalance: BigInt(newBalance),
      lastActivityAt: new Date(),
    })
    .where(sql`${loyaltyAccounts.id} = ${account.id}`);
  
  return { pointsReversed: pointsToReverse, newBalance };
}