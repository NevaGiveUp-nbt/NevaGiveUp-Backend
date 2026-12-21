import { randomUUID, createHmac } from 'node:crypto';
import {
  jest,
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { PaymentService } from './payment.service';
import type { SePayWebhookDto } from './dto/sepay-webhook.dto';

// Gọi trực tiếp phương thức của dịch vụ nên không cần chạy lịch tự động.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => { },
  CronExpression: { EVERY_5_MINUTES: '*/5 * * * *' },
}));

// Dùng cơ sở dữ liệu kiểm thử riêng trên máy với schema Prisma hiện tại.
// PAYMENT_TEST_DATABASE_URL=postgresql://.../nevagiveup%20-%20test npm test -- payment.service --runInBand
const url = process.env.PAYMENT_TEST_DATABASE_URL;
if (url) {
  const { hostname, pathname } = new URL(url);
  if (
    !['localhost', '127.0.0.1'].includes(hostname) ||
    decodeURIComponent(pathname) !== '/nevagiveup - test'
  ) {
    throw new Error(
      'Hãy đặt PAYMENT_TEST_DATABASE_URL trỏ đến cơ sở dữ liệu nevagiveup - test trên máy này.',
    );
  }
}

(url ? describe : describe.skip)(
  'Kiểm thử dịch vụ thanh toán trên PostgreSQL',
  () => {
    const secret = randomUUID();
    const config = new ConfigService({
      DATABASE_URL: url,
      SEPAY_WEBHOOK_SECRET: secret,
      SEPAY_BANK_ACCOUNT: '000000',
      SEPAY_BANK_CODE: 'TEST',
    });
    const db = new PrismaService(config);
    const service = new PaymentService(db, config);
    const amount = 500000;
    let userId: string;
    let orderId: number;
    let orderNumber: string;
    let courseId: string;
    let transactionId: number;

    beforeEach(async () => {
      userId = randomUUID();
      courseId = randomUUID();
      orderNumber = randomUUID();
      await db.user.create({
        data: { id: userId, name: 'Test', email: userId + '@example.test' },
      });
      await db.course.create({
        data: {
          id: courseId,
          title: 'Test',
          slug: courseId,
          instructor: { connect: { id: userId } },
          category: { create: { name: 'Test', slug: courseId } },
        },
      });
      const order = await db.order.create({
        data: {
          userId,
          orderNumber,
          totalAmount: amount,
          discountAmount: 0,
          subtotal: amount,
          expiresAt: new Date(Date.now() + 900000),
          orderItems: {
            create: {
              courseId,
              originalPrice: amount,
              discountAmount: 0,
              finalPrice: amount,
            },
          },
        },
      });
      orderId = order.id;
      transactionId = orderId * 10;
    });

    afterEach(async () => {
      if (process.env.KEEP_TEST_DATA === 'true') {
        return;
      }
      await db.enrollment.deleteMany({ where: { userId } });
      await db.order.deleteMany({ where: { userId } });
      await db.course.deleteMany({ where: { id: courseId } });
      await db.category.deleteMany({ where: { slug: courseId } });
      await db.user.deleteMany({ where: { id: userId } });
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    const create = () => service.createPayment(userId, { orderId });
    const find = () => service.findOne(userId, orderNumber);
    const course = () =>
      db.course.findUniqueOrThrow({ where: { id: courseId } });
    const transactions = () =>
      db.paymentTransaction.findMany({
        where: { payment: { orderId } },
        orderBy: { id: 'asc' },
      });

    function send(code: string, overrides: Partial<SePayWebhookDto> = {}) {
      const data: SePayWebhookDto = {
        id: transactionId,
        code,
        gateway: 'TEST',
        accountNumber: '000000',
        transferAmount: amount,
        transferType: 'in',
        content: code,
        transactionDate: new Date(Date.now() + 7 * 3600000)
          .toISOString()
          .slice(0, 19)
          .replace('T', ' '),
        ...overrides,
      };
      const body = Buffer.from(JSON.stringify(data));
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature =
        'sha256=' +
        createHmac('sha256', secret)
          .update(timestamp + '.')
          .update(body)
          .digest('hex');
      return service.handleSePayWebhook(data, body, signature, timestamp);
    }

    it('Chỉ tạo một yêu cầu thanh toán và một mã QR khi nhận 10 yêu cầu đồng thời', async () => {
      const results = await Promise.all(Array.from({ length: 10 }, create));
      expect(new Set(results.map((p) => p.id)).size).toBe(1);
      expect(new Set(results.map((p) => p.qrCodeUrl)).size).toBe(1);
      expect(await db.payment.count({ where: { orderId } })).toBe(1);
    });

    it('Lưu trạng thái hết hạn của đơn hàng và thanh toán trước khi trả lỗi xung đột', async () => {
      await create();
      await db.order.update({
        where: { id: orderId },
        data: { expiresAt: new Date(0) },
      });
      await expect(create()).rejects.toThrow(ConflictException);
      expect(await find()).toMatchObject({
        status: 'EXPIRED',
        order: { status: 'EXPIRED' },
      });
    });

    it('Chỉ ghi danh một lần khi nhận đồng thời 10 webhook cho cùng một giao dịch', async () => {
      const { paymentCode } = await create();
      await Promise.all(Array.from({ length: 10 }, () => send(paymentCode)));
      expect(await transactions()).toMatchObject([
        { processedAt: expect.any(Date) },
      ]);
      expect(await db.enrollment.count({ where: { userId, courseId } })).toBe(
        1,
      );
      expect((await course()).studentCount).toBe(1);
      expect(await find()).toMatchObject({
        status: 'PAID',
        order: { status: 'PAID' },
      });
    });

    it('Lưu cả ba lần chuyển tiền để đối soát và chỉ áp dụng một lần cho đơn hàng', async () => {
      const { paymentCode } = await create();
      await Promise.all([
        send(paymentCode),
        send(paymentCode, { id: transactionId + 1 }),
      ]);
      await send(paymentCode, { id: transactionId + 2 });
      const rows = await transactions();
      expect(rows).toHaveLength(3);
      expect(rows.filter((row) => row.processedAt)).toHaveLength(1);
      expect(rows[2].processedAt).toBeNull();
      expect((await course()).studentCount).toBe(1);
    });

    it('Giữ trạng thái chờ khi chuyển thiếu hoặc thừa và chấp nhận lần chuyển đúng số tiền sau đó', async () => {
      const { paymentCode } = await create();
      await send(paymentCode, { transferAmount: amount - 1 });
      await send(paymentCode, {
        id: transactionId + 1,
        transferAmount: amount + 1,
      });
      expect((await find()).status).toBe('PENDING');
      await send(paymentCode, { id: transactionId + 2 });
      expect(await transactions()).toMatchObject([
        { processedAt: null },
        { processedAt: null },
        { processedAt: expect.any(Date) },
      ]);
      expect((await find()).status).toBe('PAID');
    });

    it.each(['10:14:59', '10:15:00', '10:15:01'])(
      'Xét giao dịch lúc %s khi webhook đến sau hạn 10:15:00',
      async (time) => {
        const { paymentCode } = await create();
        const expiresAt = new Date('2025-01-01T10:15:00+07:00');
        await db.order.update({ where: { id: orderId }, data: { expiresAt } });
        await db.payment.updateMany({
          where: { orderId },
          data: { expiresAt },
        });
        await expect(create()).rejects.toThrow(ConflictException);
        await send(paymentCode, { transactionDate: '2025-01-01 ' + time });
        const accepted = time !== '10:15:01';
        const status = accepted ? 'PAID' : 'EXPIRED';
        expect(await find()).toMatchObject({ status, order: { status } });
        expect(await transactions()).toMatchObject([
          { processedAt: accepted ? expect.any(Date) : null },
        ]);
        expect((await course()).studentCount).toBe(accepted ? 1 : 0);
      },
    );

    it('Hoàn tác toàn bộ thay đổi khi cập nhật khóa học thất bại và cho phép thử lại', async () => {
      const { paymentCode } = await create();
      // Gây tràn số nguyên trong PostgreSQL khi tăng số học viên sau bước ghi danh.
      await db.course.update({
        where: { id: courseId },
        data: { studentCount: 2147483647 },
      });
      await expect(send(paymentCode)).rejects.toThrow();
      expect(await transactions()).toHaveLength(0);
      expect(await find()).toMatchObject({
        status: 'PENDING',
        order: { status: 'PENDING' },
      });
      expect(await db.enrollment.count({ where: { userId, courseId } })).toBe(
        0,
      );
      await db.course.update({
        where: { id: courseId },
        data: { studentCount: 0 },
      });
      await send(paymentCode);
      expect((await find()).status).toBe('PAID');
      expect((await course()).studentCount).toBe(1);
    });

    it('Giữ nguyên tiến độ đã hoàn thành và số học viên khi người học đã ghi danh', async () => {
      const { paymentCode } = await create();
      await db.enrollment.create({
        data: { userId, courseId, status: 'COMPLETED', progress: 100 },
      });
      await db.course.update({
        where: { id: courseId },
        data: { studentCount: 1 },
      });
      await send(paymentCode);
      expect(
        await db.enrollment.findFirst({ where: { userId, courseId } }),
      ).toMatchObject({ status: 'COMPLETED', progress: 100, orderId: null });
      expect((await course()).studentCount).toBe(1);
    });

    it.each([
      {
        label: 'đã thanh toán',
        orderStatus: OrderStatus.PAID,
        status: PaymentStatus.PAID,
      },
      {
        label: 'đang chờ thanh toán',
        orderStatus: OrderStatus.PENDING,
        status: PaymentStatus.PROCESSING,
      },
      {
        label: 'đã hoàn tiền',
        orderStatus: OrderStatus.REFUNDED,
        status: PaymentStatus.REFUNDED,
      },
    ] as const)(
      'Ưu tiên bản ghi thanh toán phù hợp với đơn $label dù có lần thanh toán thất bại mới hơn',
      async ({ orderStatus, status }) => {
        const payment = await create();
        await db.order.update({
          where: { id: orderId },
          data: { status: orderStatus },
        });
        await db.payment.update({
          where: { id: payment.id },
          data: { status },
        });
        await db.payment.create({
          data: {
            orderId,
            provider: 'SEPAY',
            method: 'BANK_TRANSFER',
            paymentCode: randomUUID(),
            amount,
            status: 'FAILED',
          },
        });
        expect((await find()).id).toBe(payment.id);
      },
    );

    it('Chọn lần thanh toán có ID lớn nhất khi các bản ghi của đơn hết hạn có cùng thời điểm tạo', async () => {
      const payment = await create();
      await db.order.update({
        where: { id: orderId },
        data: { status: 'EXPIRED' },
      });
      await db.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED' },
      });
      const latest = await db.payment.create({
        data: {
          orderId,
          provider: 'SEPAY',
          method: 'BANK_TRANSFER',
          paymentCode: randomUUID(),
          amount,
          status: 'EXPIRED',
          createdAt: payment.createdAt,
        },
      });
      expect((await find()).id).toBe(latest.id);
    });

    it('Chỉ chủ đơn hàng được tạo và tra cứu yêu cầu thanh toán', async () => {
      await create();
      const other = randomUUID();
      await expect(service.createPayment(other, { orderId })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.findOne(other, orderNumber)).rejects.toThrow(
        NotFoundException,
      );
    });
  },
);
