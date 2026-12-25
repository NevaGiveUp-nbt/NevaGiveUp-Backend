import { describe, expect, it } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  calculateCartSummary,
  calculateCoursePricing,
} from '../CoursePricing.util';

const money = (value: string) => new Prisma.Decimal(value);
const course = (price: string, discount: string) =>
  calculateCoursePricing(money(price), money(discount));

describe('Tính giá một khóa học trả phí', () => {
  it.each([
    ['giữ giá gốc khi không giảm', '399000', '0', '399000', '0', 0],
    ['dùng giá bán sau giảm', '399000', '249000', '249000', '150000', 38],
    [
      'không tính giảm khi giá bán bằng giá gốc',
      '399000',
      '399000',
      '399000',
      '0',
      0,
    ],
    [
      'làm tròn mức giảm 12,5% thành 13%',
      '80000',
      '70000',
      '70000',
      '10000',
      13,
    ],
  ] as const)('%s', (_, price, discount, final, savings, percent) => {
    expect(course(price, discount)).toEqual({
      originalPrice: money(price),
      finalPrice: money(final),
      discountAmount: money(savings),
      discountPercent: percent,
    });
  });

  it.each([
    ['giá gốc bằng 0', '0', '0'],
    ['giá gốc âm', '-1', '0'],
    ['giá bán âm', '100000', '-1'],
    ['giá bán vượt giá gốc', '100000', '100001'],
  ] as const)('Từ chối khi %s', (_, price, discount) => {
    expect(() => course(price, discount)).toThrow(ConflictException);
  });
});

describe('Tính tổng giỏ hàng', () => {
  it.each([
    ['Giỏ trống có tổng và phần trăm giảm bằng 0', [], '0', '0', '0', 0],
    [
      'Một khóa có giá bán sau giảm',
      [course('500000', '350000')],
      '500000',
      '350000',
      '150000',
      30,
    ],
    [
      'Cộng giá gốc khi mọi khóa đều không giảm',
      [course('200000', '0'), course('300000', '0')],
      '500000',
      '500000',
      '0',
      0,
    ],
    [
      'Tính cả khóa giảm giá và khóa có giá gốc',
      [course('800000', '500000'), course('200000', '0')],
      '1000000',
      '700000',
      '300000',
      30,
    ],
    [
      'Tính mức giảm 57% từ tổng tiền tiết kiệm của ba khóa',
      [
        course('399000', '249000'),
        course('839000', '229000'),
        course('399000', '229000'),
      ],
      '1637000',
      '707000',
      '930000',
      57,
    ],
    [
      'Cộng chính xác số thập phân và chỉ làm tròn phần trăm',
      [course('0.30', '0.10'), course('0.20', '0')],
      '0.50',
      '0.30',
      '0.20',
      40,
    ],
  ] as const)('%s', (_, items, subtotal, total, savings, percent) => {
    expect(calculateCartSummary([...items])).toEqual({
      subtotal: money(subtotal),
      totalAmount: money(total),
      discountAmount: money(savings),
      discountPercent: percent,
      currency: 'VND',
    });
  });
});
