import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// tính toán giá của một khóa học
export const calculateCoursePricing = (
  price: Prisma.Decimal,
  discount: Prisma.Decimal,
) => {
  if (price.lessThanOrEqualTo(0)) {
    throw new ConflictException('Giá gốc khóa học không hợp lệ');
  }

  if (discount.lessThan(0) || discount.greaterThan(price)) {
    throw new ConflictException('Giá bán của khóa học không hợp lệ');
  }

  const originalPrice = price;

  const finalPrice = discount.isZero() ? originalPrice : discount;
  const discountAmount = originalPrice.minus(finalPrice);

  const discountPercent = discountAmount
    .dividedBy(originalPrice)
    .times(100)
    .toDecimalPlaces(0)
    .toNumber();

  return {
    originalPrice,
    finalPrice,
    discountAmount,
    discountPercent,
  };
};

type CoursePricing = ReturnType<typeof calculateCoursePricing>;

// tính toán giá tổng cộng trong giỏ hàng
export const calculateCartSummary = (items: CoursePricing[]) => {
  let subtotal = new Prisma.Decimal(0);
  let totalAmount = new Prisma.Decimal(0);

  for (const item of items) {
    subtotal = subtotal.plus(item.originalPrice);
    totalAmount = totalAmount.plus(item.finalPrice);
  }

  const discountAmount = subtotal.minus(totalAmount);
  const discountPercent = subtotal.isZero()
    ? 0
    : discountAmount
        .dividedBy(subtotal)
        .times(100)
        .toDecimalPlaces(0)
        .toNumber();
  return {
    subtotal,
    totalAmount,
    discountAmount,
    discountPercent,
    currency: 'VND',
  };
};
