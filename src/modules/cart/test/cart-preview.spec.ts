import { randomUUID } from 'node:crypto';
import { expect, it, jest } from '@jest/globals';
import request from 'supertest';
import { describeCart, setupCartTest } from './cart-test.setup';

describeCart('Xem trước giỏ hàng của khách', () => {
  const { server, db, a, b, c, free, hidden, deleted, invalid } =
    setupCartTest();
  const post = (body: object) =>
    request(server()).post('/api/v1/cart/preview').send(body);
  const zero = {
    subtotal: '0',
    totalAmount: '0',
    discountAmount: '0',
    discountPercent: 0,
    currency: 'VND',
  };

  it('Trả giỏ rỗng mà không truy vấn khóa học', async () => {
    const lookup = jest.spyOn(db.course, 'findMany');
    try {
      const { body } = await post({ courseIds: [] }).expect(200);
      expect(body.data).toEqual({
        totalItems: 0,
        availableItems: 0,
        items: [],
        summary: zero,
      });
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('Khách xem được thông tin công khai và giá bán mà không cần đăng nhập', async () => {
    const { body } = await post({ courseIds: [a] }).expect(200);
    expect(body).toMatchObject({
      statusCode: 200,
      message: 'Lấy thông tin giỏ hàng thành công',
    });
    expect(body.data.items).toEqual([
      {
        courseId: a,
        title: 'Khóa học ' + a,
        slug: a,
        thumbnail: null,
        instructorName: 'Giảng viên thử nghiệm',
        averageRating: 0,
        reviewCount: 0,
        level: 'BEGINNER',
        originalPrice: '399000',
        finalPrice: '249000',
        discountAmount: '150000',
        discountPercent: 38,
        isAvailable: true,
        unavailableReason: null,
      },
    ]);
  });

  it('Giữ thứ tự yêu cầu và tính đúng tổng 707.000đ, giảm 57%', async () => {
    const { body } = await post({ courseIds: [c, a, b] }).expect(200);
    expect(body.data).toMatchObject({
      totalItems: 3,
      availableItems: 3,
      items: [{ courseId: c }, { courseId: a }, { courseId: b }],
      summary: {
        subtotal: '1637000',
        totalAmount: '707000',
        discountAmount: '930000',
        discountPercent: 57,
        currency: 'VND',
      },
    });
  });

  it.each([
    ['miễn phí', free],
    ['đã gỡ', hidden],
    ['đã xóa', deleted],
    ['không tồn tại', randomUUID()],
  ])('Ẩn thông tin và loại khỏi tổng tiền đối với khóa %s', async (_, id) => {
    const { body } = await post({ courseIds: [id] }).expect(200);
    expect(body.data).toEqual({
      totalItems: 1,
      availableItems: 0,
      items: [
        {
          courseId: id,
          isAvailable: false,
          unavailableReason: 'Khóa học không còn khả dụng',
        },
      ],
      summary: zero,
    });
  });

  it('Vẫn tính tiền khóa hợp lệ khi khóa khác bị lỗi giá hoặc đã gỡ', async () => {
    const { body } = await post({ courseIds: [invalid, a, hidden] }).expect(
      200,
    );
    expect(body.data).toMatchObject({
      totalItems: 3,
      availableItems: 1,
      items: [
        {
          courseId: invalid,
          isAvailable: false,
          unavailableReason: 'Giá khóa học hiện không hợp lệ',
        },
        { courseId: a, isAvailable: true },
        { courseId: hidden, isAvailable: false },
      ],
      summary: {
        totalAmount: '249000',
        subtotal: '399000',
        discountAmount: '150000',
      },
    });
  });

  it.each([
    ['thiếu danh sách', {}],
    ['danh sách rỗng kiểu null', { courseIds: null }],
    ['dữ liệu không phải mảng', { courseIds: a }],
    ['mã khóa học sai định dạng', { courseIds: ['abc'] }],
    ['mã khóa học trùng', { courseIds: [a, a] }],
    [
      'quá 100 mã',
      { courseIds: Array.from({ length: 101 }, () => randomUUID()) },
    ],
    ['gửi kèm giá từ trình duyệt', { courseIds: [a], price: 1 }],
  ] as const)('Từ chối yêu cầu khi %s', async (_, payload) => {
    await post(payload).expect(400);
  });

  it('Chấp nhận đúng 100 mã khóa học', async () => {
    const { body } = await post({
      courseIds: Array.from({ length: 100 }, () => randomUUID()),
    }).expect(200);
    expect(body.data.totalItems).toBe(100);
  });

  it('Xem trước nhiều lần không thêm khóa vào giỏ hoặc đơn hàng', async () => {
    await post({ courseIds: [a, b] }).expect(200);
    await post({ courseIds: [a, b] }).expect(200);
    const where = { courseId: { in: [a, b] } };
    expect(await db.cartItem.count({ where })).toBe(0);
    expect(await db.orderItem.count({ where })).toBe(0);
  });
});
