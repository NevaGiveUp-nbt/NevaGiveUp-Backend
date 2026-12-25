import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import { Logger } from '@nestjs/common';
import {
  describeCart,
  setupCartTest,
} from '@/modules/cart/test/cart-test.setup';
import { PaymentController } from '@/modules/payment/payment.controller';
import { PaymentService } from '@/modules/payment/payment.service';
import { OrdersController } from '../orders.controller';
import { OrdersService } from '../orders.service';

// Không chạy lịch dọn đơn khi kiểm tra webhook trên PostgreSQL.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => {},
  CronExpression: { EVERY_5_MINUTES: '*/5 * * * *' },
}));

describeCart('Đặt hàng, thanh toán và ghi danh', () => {
  const { db, server, token, webhookSecret, a, b, c, free, hidden } =
    setupCartTest({
      controllers: [OrdersController, PaymentController],
      providers: [OrdersService, PaymentService],
    });
  const api = '/api/v1';
  let userId: string;
  let otherId: string;
  beforeEach(async () => {
    userId = randomUUID();
    otherId = randomUUID();
    await db.user.createMany({
      data: [userId, otherId].map((id) => ({
        id,
        name: 'Học viên kiểm thử đặt hàng',
        email: id + '@example.test',
      })),
    });
  });
  afterEach(async () => {
    if (process.env.KEEP_TEST_DATA === 'true') return;
    const ids = [userId, otherId];
    await db.order.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });

  const post = (route: string, body: object, id = userId) =>
    request(server())
      .post(api + route)
      .auth(token(id), { type: 'bearer' })
      .send(body);
  const fill = (courseIds: string[], id = userId) =>
    post('/cart/merge', { courseIds }, id).expect(200);
  const item = (courseId: string) => ({
    courseId,
    expectedPrice: courseId === a ? '249000' : '229000',
  });
  const checkout = (...ids: string[]) =>
    post('/orders/checkout', { items: ids.map(item) });
  const count = () => db.order.count({ where: { userId } });
  const remaining = async (id = userId) =>
    (
      await db.cartItem.findMany({
        where: { cart: { userId: id } },
        select: { courseId: true },
      })
    )
      .map((x) => x.courseId)
      .sort();
  const details = (orderNumber: string, id = userId) =>
    request(server())
      .get(api + '/payment/' + orderNumber)
      .auth(token(id), { type: 'bearer' });
  async function paymentFor(orderId: number) {
    const res = await post('/payment', { orderId }).expect(201);
    return res.body.data as {
      id: number;
      paymentCode: string;
      qrCodeUrl: string;
    };
  }
  function webhook(
    payment: { id: number; paymentCode: string },
    amount: number,
    transactionDate = new Date(Date.now() + 7 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' '),
  ) {
    const body = JSON.stringify({
      id: 1_000_000_000 + payment.id,
      code: payment.paymentCode,
      content: payment.paymentCode,
      transferAmount: amount,
      transferType: 'in',
      gateway: 'TEST',
      accountNumber: '000000',
      transactionDate,
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', webhookSecret)
      .update(ts + '.' + body)
      .digest('hex');
    return request(server())
      .post(api + '/payment/webhook/sepay')
      .type('json')
      .set('x-sepay-timestamp', ts)
      .set('x-sepay-signature', 'sha256=' + signature)
      .send(body);
  }
  it('Từ chối giá lẻ từ dữ liệu cũ cho cả mua ngay và đặt từ giỏ', async () => {
    await fill([a]);
    await db.course.update({ where: { id: a }, data: { price: '399000.50' } });
    try {
      await checkout(a).expect(409);
      await post('/orders', { courseId: a }).expect(409);
      expect(await count()).toBe(0);
    } finally {
      await db.course.update({ where: { id: a }, data: { price: 399000 } });
    }
  });
  it('Không tạo mã QR nếu đơn VND cũ có tổng tiền lẻ', async () => {
    const order = (await post('/orders', { courseId: a }).expect(201)).body
      .data;
    await db.order.update({
      where: { id: order.id },
      data: { totalAmount: '249000.50' },
    });
    await post('/payment', { orderId: order.id }).expect(409);
    expect(await db.payment.count({ where: { orderId: order.id } })).toBe(0);
  });
  it('Yêu cầu đăng nhập khi đặt hàng từ giỏ', async () => {
    await request(server())
      .post(api + '/orders/checkout')
      .send({ items: [item(a)] })
      .expect(401);
  });
  it('Trả lỗi 400 nếu mua ngay thiếu mã khóa học', async () => {
    await post('/orders', {}).expect(400);
    expect(await count()).toBe(0);
  });
  it.each([
    ['danh sách rỗng', []],
    ['mã trùng', [item(a), item(a)]],
    ['thiếu giá xác nhận', [{ courseId: a }]],
    ['giá lẻ', [{ courseId: a, expectedPrice: '249000.5' }]],
    ['hơn 100 khóa', Array.from({ length: 101 }, () => item(randomUUID()))],
  ] as const)('Từ chối đơn có %s', async (_, items) => {
    await post('/orders/checkout', { items }).expect(400);
    expect(await count()).toBe(0);
  });
  it('Không đặt được khóa chỉ có trong giỏ của tài khoản khác', async () => {
    await fill([a]);
    await fill([b], otherId);
    expect((await checkout(a, b).expect(409)).body.code).toBe('CART_CHANGED');
    expect(await count()).toBe(0);
  });
  it('Giá đã đổi thì yêu cầu xác nhận lại cả đơn', async () => {
    await fill([a, b]);
    const res = await post('/orders/checkout', {
      items: [item(a), { courseId: b, expectedPrice: '1' }],
    }).expect(409);
    expect(res.body).toMatchObject({
      code: 'PRICE_CHANGED',
      courseId: b,
      currentPrice: '229000',
    });
    expect(await count()).toBe(0);
  });
  it('Không tạo đơn một phần khi có khóa đã gỡ hoặc đã ghi danh', async () => {
    await db.cart.create({
      data: {
        userId,
        items: {
          create: [a, b, hidden].map((courseId) => ({
            courseId,
            priceAtAddition: 1,
          })),
        },
      },
    });
    expect((await checkout(a, hidden).expect(409)).body.code).toBe(
      'COURSE_UNAVAILABLE',
    );
    await db.enrollment.create({ data: { courseId: b, userId } });
    expect((await checkout(a, b).expect(409)).body.code).toBe(
      'COURSE_ALREADY_OWNED',
    );
    expect(await count()).toBe(0);
  });
  it('Không tạo đơn mua ngay cho khóa miễn phí', async () => {
    await post('/orders', { courseId: free }).expect(400);
    expect(await count()).toBe(0);
  });
  it('Dùng chung một đơn cho 10 yêu cầu đồng thời kể cả khi đảo thứ tự khóa', async () => {
    await fill([a, b]);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? checkout(b, a) : checkout(a, b)).expect(201),
      ),
    );
    expect(new Set(results.map((r) => r.body.data.id as number)).size).toBe(1);
    expect(
      new Set(results.map((r) => r.body.data.expiresAt as string)).size,
    ).toBe(1);
    expect(await count()).toBe(1);
  });
  it('Mua ngay và giỏ hàng dùng lại đơn giống nhau, chặn đơn trùng một phần', async () => {
    await fill([a, b]);
    const order = (await post('/orders', { courseId: a }).expect(201)).body
      .data;
    expect((await checkout(a).expect(201)).body.data.id).toBe(order.id);
    expect((await checkout(a, b).expect(409)).body).toMatchObject({
      code: 'ORDER_OVERLAP',
      orderNumber: order.orderNumber,
    });
    await checkout(b).expect(201);
    expect(await count()).toBe(2);
  });
  it('Tạo đơn mới khi đơn trước hết hạn và giữ các khóa trong giỏ', async () => {
    await fill([a, b]);
    const first = (await checkout(a, b).expect(201)).body.data;
    await db.order.update({
      where: { id: first.id },
      data: { expiresAt: new Date(0) },
    });
    expect((await checkout(a, b).expect(201)).body.data.id).not.toBe(first.id);
    expect(await remaining()).toEqual([a, b].sort());
  });
  it('Trang thanh toán dùng giá đã chốt và chỉ chủ đơn được xem', async () => {
    await fill([a, b]);
    const order = (await checkout(a, b).expect(201)).body.data;
    const payment = await paymentFor(order.id);
    expect(new URL(payment.qrCodeUrl).searchParams.get('amount')).toBe(
      '478000',
    );
    await details(order.orderNumber, otherId).expect(404);
    await db.course.update({ where: { id: a }, data: { discount: 299000 } });
    try {
      const res = await details(order.orderNumber).expect(200);
      expect(res.body.data.order).toMatchObject({
        subtotal: '1238000',
        discountAmount: '760000',
        totalAmount: '478000',
      });
      expect(res.body.data.order.orderItems).toHaveLength(2);
      expect(res.body.data.order.orderItems).toContainEqual(
        expect.objectContaining({
          courseId: a,
          originalPrice: '399000',
          discountAmount: '150000',
          finalPrice: '249000',
          course: { title: 'Khóa học ' + a, slug: a, thumbnail: null },
        }),
      );
    } finally {
      await db.course.update({ where: { id: a }, data: { discount: 249000 } });
    }
  });
  it('Chuyển sai số tiền giữ nguyên giỏ và chưa cấp quyền học', async () => {
    await fill([a, b]);
    const order = (await checkout(a, b).expect(201)).body.data;
    const payment = await paymentFor(order.id);
    await webhook(payment, 477999).expect(201);
    expect(await remaining()).toEqual([a, b].sort());
    expect(await db.enrollment.count({ where: { userId } })).toBe(0);
    expect((await details(order.orderNumber)).body.data.status).toBe('PENDING');
  });
  it('Mua ngay thành công cũng xóa khóa vừa mua khỏi giỏ', async () => {
    await fill([a, c]);
    const order = (await post('/orders', { courseId: c }).expect(201)).body
      .data;
    await webhook(await paymentFor(order.id), 229000).expect(201);
    expect(await remaining()).toEqual([a]);
  });
  it('Giao dịch đúng hạn vẫn cấp quyền và dọn giỏ khi thông báo đến sau lúc hết hạn', async () => {
    await fill([a, b, c]);
    const order = (await checkout(a, b).expect(201)).body.data;
    const payment = await paymentFor(order.id);
    const expiresAt = new Date('2025-01-01T10:15:00+07:00');
    await db.order.update({
      where: { id: order.id },
      data: { expiresAt, status: 'EXPIRED' },
    });
    await db.payment.update({
      where: { id: payment.id },
      data: { expiresAt, status: 'EXPIRED' },
    });
    await webhook(payment, 478000, '2025-01-01 10:14:59').expect(201);
    expect(await remaining()).toEqual([c]);
    expect(
      await db.enrollment.count({ where: { userId, orderId: order.id } }),
    ).toBe(2);
    expect((await details(order.orderNumber)).body.data.status).toBe('PAID');
  });
  it('Hoàn tác cả đơn khi tăng số học viên thất bại, sau đó nhận lại được webhook', async () => {
    await fill([a, b]);
    const order = (await checkout(a, b).expect(201)).body.data;
    const payment = await paymentFor(order.id);
    const previous = await db.course.findUniqueOrThrow({
      where: { id: b },
      select: { studentCount: true },
    });
    // Gây tràn số nguyên tại PostgreSQL sau khi đã ghi danh.
    await db.course.update({
      where: { id: b },
      data: { studentCount: 2147483647 },
    });
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    try {
      await webhook(payment, 478000).expect(500);
    } finally {
      log.mockRestore();
      await db.course.update({ where: { id: b }, data: previous });
    }
    expect((await details(order.orderNumber)).body.data).toMatchObject({
      status: 'PENDING',
      order: { status: 'PENDING' },
    });
    expect(
      await db.paymentTransaction.count({ where: { paymentId: payment.id } }),
    ).toBe(0);
    expect(await db.enrollment.count({ where: { userId } })).toBe(0);
    expect(await remaining()).toEqual([a, b].sort());
    await webhook(payment, 478000).expect(201);
    expect(await remaining()).toEqual([]);
    expect(await db.enrollment.count({ where: { userId } })).toBe(2);
  });
  it('Webhook lặp chỉ ghi danh một lần mỗi khóa và chỉ dọn phần giỏ đã mua của chủ đơn', async () => {
    await fill([a, b, c]);
    await fill([a, b], otherId);
    const order = (await checkout(a, b).expect(201)).body.data;
    const payment = await paymentFor(order.id);
    const counts = () =>
      db.course.findMany({
        where: { id: { in: [a, b] } },
        orderBy: { id: 'asc' },
        select: { studentCount: true },
      });
    const before = await counts();
    await Promise.all([
      webhook(payment, 478000).expect(201),
      webhook(payment, 478000).expect(201),
    ]);
    expect(await counts()).toEqual(
      before.map((x) => ({ studentCount: x.studentCount + 1 })),
    );
    expect(
      await db.enrollment.count({
        where: { userId, orderId: order.id, courseId: { in: [a, b] } },
      }),
    ).toBe(2);
    expect(
      await db.paymentTransaction.count({
        where: { paymentId: payment.id, processedAt: { not: null } },
      }),
    ).toBe(1);
    expect(await remaining()).toEqual([c]);
    expect(await remaining(otherId)).toEqual([a, b].sort());
    expect((await details(order.orderNumber)).body.data).toMatchObject({
      status: 'PAID',
      order: { status: 'PAID' },
    });
  });
});
