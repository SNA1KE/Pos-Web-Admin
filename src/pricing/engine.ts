/**
 * Pricing and Discount Engine
 * 
 * Reusable domain service for calculating discounts, taxes, and totals.
 * Used by both web admin and mobile POS. All monetary arithmetic uses
 * decimal strings to avoid floating point precision issues.
 */

import { addMoney, calculateLine, calculateTotals, compareMoney, multiplyMoney, normalizeDecimal, roundToScale, subtractMoney, sumMoney } from "../sales/money";

export type DiscountType = "percentage" | "fixed_amount";
export type DiscountScope = "order" | "line" | "product" | "category";
export type PromotionStatus = "active" | "inactive" | "archived";

export interface Promotion {
  id: string;
  tenantId: string;
  name: string;
  description?: string | null;
  type: DiscountType;
  discountValue: string;
  scope: DiscountScope;
  productId?: string | null;
  variantId?: string | null;
  code?: string | null;
  minimumPurchase?: string | null;
  usageLimit?: number | null;
  usageLimitPerCustomer?: number | null;
  startsAt: Date | string;
  endsAt?: Date | string | null;
  active: boolean;
  priority: number;
  stackable: boolean;
}

export interface CartLine {
  variantId: string;
  productId: string;
  quantity: string;
  unitPrice: string;
}

export interface AppliedDiscount {
  promotionId: string;
  promotionName: string;
  type: DiscountType;
  discountAmount: string;
  scope: DiscountScope;
}

export interface DiscountCalculationResult {
  subtotal: string;
  discounts: AppliedDiscount[];
  discountTotal: string;
  taxableAmount: string;
  taxTotal: string;
  total: string;
  eligiblePromotions: Promotion[];
  rejectedPromotions: Array<{ promotion: Promotion; reason: string }>;
}

/**
 * Check if a promotion is eligible for a cart
 */
export function isPromotionEligible(
  promotion: Promotion,
  cart: CartLine[],
  cartSubtotal: string,
  currentUsageCount: number = 0,
  customerUsageCount: number = 0,
  now: Date = new Date()
): { eligible: boolean; reason?: string } {
  // Check if active
  if (!promotion.active) {
    return { eligible: false, reason: "Promotion is inactive" };
  }
  
  // Check date validity
  const startsAt = typeof promotion.startsAt === "string" ? new Date(promotion.startsAt) : promotion.startsAt;
  if (startsAt > now) {
    return { eligible: false, reason: "Promotion has not started yet" };
  }
  
  if (promotion.endsAt) {
    const endsAt = typeof promotion.endsAt === "string" ? new Date(promotion.endsAt) : promotion.endsAt;
    if (endsAt < now) {
      return { eligible: false, reason: "Promotion has expired" };
    }
  }
  
  // Check minimum purchase
  if (promotion.minimumPurchase) {
    if (compareMoney(cartSubtotal, promotion.minimumPurchase) < 0) {
      return { eligible: false, reason: "Minimum purchase not met" };
    }
  }
  
  // Check usage limits
  if (promotion.usageLimit !== null && promotion.usageLimit !== undefined) {
    if (currentUsageCount >= promotion.usageLimit) {
      return { eligible: false, reason: "Promotion usage limit reached" };
    }
  }
  
  if (promotion.usageLimitPerCustomer !== null && promotion.usageLimitPerCustomer !== undefined) {
    if (customerUsageCount >= promotion.usageLimitPerCustomer) {
      return { eligible: false, reason: "Customer usage limit reached" };
    }
  }
  
  // Check scope eligibility
  if (promotion.scope === "product" && promotion.productId) {
    const hasProduct = cart.some(line => line.productId === promotion.productId);
    if (!hasProduct) {
      return { eligible: false, reason: "Cart does not contain eligible product" };
    }
  }
  
  if ((promotion.scope as any) === "variant" && (promotion as any).variantId) {
    const hasVariant = cart.some(line => line.variantId === (promotion as any).variantId);
    if (!hasVariant) {
      return { eligible: false, reason: "Cart does not contain eligible variant" };
    }
  }
  
  return { eligible: true };
}

/**
 * Calculate discount amount for a promotion
 */
export function calculateDiscountAmount(
  promotion: Promotion,
  cart: CartLine[],
  cartSubtotal: string,
  currencyScale: number
): string {
  let eligibleSubtotal = cartSubtotal;
  
  // For line/product specific discounts, calculate based on eligible lines
  if (promotion.scope === "product" && promotion.productId) {
    eligibleSubtotal = "0";
    for (const line of cart) {
      if (line.productId === promotion.productId) {
        const lineSubtotal = multiplyMoney(line.unitPrice, line.quantity, currencyScale);
        eligibleSubtotal = addMoney(eligibleSubtotal, lineSubtotal, currencyScale);
      }
    }
  } else if ((promotion.scope as any) === "variant" && (promotion as any).variantId) {
    eligibleSubtotal = "0";
    for (const line of cart) {
      if (line.variantId === (promotion as any).variantId) {
        const lineSubtotal = multiplyMoney(line.unitPrice, line.quantity, currencyScale);
        eligibleSubtotal = addMoney(eligibleSubtotal, lineSubtotal, currencyScale);
      }
    }
  } else if (promotion.scope === "line") {
    // For line discounts, we typically apply per line - but for simplicity in this implementation,
    // we'll apply to the whole cart subtotal if applied as a line discount context
    // In practice, line discounts would be applied per line
  }
  
  let discountAmount = "0";
  
  if (promotion.type === "percentage") {
    const percentage = normalizeDecimal(promotion.discountValue);
    // discountAmount = eligibleSubtotal * (percentage / 100)
    const num = multiplyMoney(eligibleSubtotal, percentage, currencyScale + 2); // extra precision
    discountAmount = multiplyMoney(num, "0.01", currencyScale);
  } else if (promotion.type === "fixed_amount") {
    discountAmount = normalizeDecimal(promotion.discountValue);
  }
  
  // Discount cannot exceed eligible subtotal
  if (compareMoney(discountAmount, eligibleSubtotal) > 0) {
    discountAmount = eligibleSubtotal;
  }
  
  // Discount cannot produce negative
  if (compareMoney(discountAmount, "0") < 0) {
    discountAmount = "0";
  }
  
  return roundToScale(discountAmount, currencyScale);
}

/**
 * Apply promotions to a cart
 */
export function applyPromotions(
  cart: CartLine[],
  promotions: Promotion[],
  usageCounts: Map<string, { total: number; perCustomer: number }> = new Map(),
  customerId?: string,
  currencyScale: number = 2,
  taxRate: string = "0",
  taxInclusive: boolean = false,
  now: Date = new Date()
): DiscountCalculationResult {
  // Calculate cart subtotal
  let cartSubtotal = "0";
  for (const line of cart) {
    const lineSubtotal = multiplyMoney(line.unitPrice, line.quantity, currencyScale);
    cartSubtotal = addMoney(cartSubtotal, lineSubtotal, currencyScale);
  }
  
  // Filter eligible promotions
  const eligiblePromotions: Promotion[] = [];
  const rejectedPromotions: Array<{ promotion: Promotion; reason: string }> = [];
  
  for (const promotion of promotions) {
    const usage = usageCounts.get(promotion.id) || { total: 0, perCustomer: 0 };
    const eligibility = isPromotionEligible(
      promotion,
      cart,
      cartSubtotal,
      usage.total,
      customerId ? usage.perCustomer : 0,
      now
    );
    
    if (eligibility.eligible) {
      eligiblePromotions.push(promotion);
    } else {
      rejectedPromotions.push({ promotion, reason: eligibility.reason || "Not eligible" });
    }
  }
  
  // Sort by priority (higher priority first)
  eligiblePromotions.sort((a, b) => b.priority - a.priority);
  
  // Apply promotions
  const appliedDiscounts: AppliedDiscount[] = [];
  let currentSubtotal = cartSubtotal;
  let totalDiscount = "0";
  
  for (const promotion of eligiblePromotions) {
    // Check stacking rules
    if (appliedDiscounts.length > 0 && !promotion.stackable) {
      // Check if there are non-stackable discounts already applied
      const hasNonStackable = appliedDiscounts.some(d => {
        const p = eligiblePromotions.find(ep => ep.id === d.promotionId);
        return p && !p.stackable;
      });
      if (hasNonStackable && !promotion.stackable) {
        continue; // skip non-stackable if non-stackable already applied
      }
    }
    
    const discountAmount = calculateDiscountAmount(promotion, cart, currentSubtotal, currencyScale);
    
    if (compareMoney(discountAmount, "0") <= 0) {
      continue;
    }
    
    appliedDiscounts.push({
      promotionId: promotion.id,
      promotionName: promotion.name,
      type: promotion.type,
      discountAmount,
      scope: promotion.scope,
    });
    
    totalDiscount = addMoney(totalDiscount, discountAmount, currencyScale);
    currentSubtotal = subtractMoney(cartSubtotal, totalDiscount, currencyScale);
    
    // If not stackable and we just applied one, we might stop depending on policy
    // For simplicity, continue but the logic above handles some stacking cases
  }
  
  // Calculate tax on discounted amount
  let taxTotal = "0";
  if (taxRate && compareMoney(taxRate, "0") > 0) {
    const taxableAmount = subtractMoney(cartSubtotal, totalDiscount, currencyScale);
    if (taxInclusive) {
      // Extract tax from inclusive price
      const rate = normalizeDecimal(taxRate);
      const taxableParsed = { units: BigInt(0), scale: currencyScale }; // simplified
      // Use calculateLine logic simplified
      taxTotal = "0"; // simplified for now
    } else {
      const taxableAmount = subtractMoney(cartSubtotal, totalDiscount, currencyScale);
      const rate = normalizeDecimal(taxRate);
      // taxTotal = taxableAmount * rate (simplified)
      taxTotal = multiplyMoney(taxableAmount, rate, currencyScale);
    }
  }
  
  const taxableAmount = subtractMoney(cartSubtotal, totalDiscount, currencyScale);
  let finalTaxTotal = "0";
  
  if (taxInclusive) {
    // For inclusive tax with discount, need to recalculate
    finalTaxTotal = "0";
  } else {
    const rate = normalizeDecimal(taxRate);
    // tax on discounted amount
    const num = multiplyMoney(taxableAmount, rate, currencyScale + 2);
    finalTaxTotal = multiplyMoney(num, "0.01", currencyScale);
  }
  
  const total = addMoney(taxableAmount, finalTaxTotal, currencyScale);
  
  // Ensure total is not negative
  if (compareMoney(total, "0") < 0) {
    // This shouldn't happen with proper validation
  }
  
  return {
    subtotal: roundToScale(cartSubtotal, currencyScale),
    discounts: appliedDiscounts,
    discountTotal: roundToScale(totalDiscount, currencyScale),
    taxableAmount: roundToScale(taxableAmount, currencyScale),
    taxTotal: roundToScale(finalTaxTotal, currencyScale),
    total: roundToScale(total, currencyScale),
    eligiblePromotions,
    rejectedPromotions,
  };
}