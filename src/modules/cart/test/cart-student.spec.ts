import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { describeCart, setupCartTest } from './cart-test.setup';

describeCart('Giỏ hàng tài khoản và đồng bộ giỏ khách', () => {
  const { server, token, db, a, b, c, free, hidden, deleted, invalid } =
    setupCartTest();
  const path = '/api/v1/cart';
  let userId: string;
  let otherId: string;
  beforeEach(async () => {
    userId = randomUUID();
    otherId = randomUUID();
    await db.user.createMany({
      data: [userId, otherId].map((id) => ({
        id,
        name: 'Học viên kiểm thử giỏ hàng',
        email: id + '@example.test',
      })),
    });
  });
  afterEach(async () => {
    if (process.env.KEEP_TEST_DATA !== 'true') {
      await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    }
  });

  const get = (id = userId) =>
    request(server()).get(path).auth(token(id), { type: 'bearer' }).expect(200);
  const add = (courseId: string, id = userId) =>
    request(server())
      .post(path + '/items')
      .auth(token(id), { type: 'bearer' })
      .send({ courseId });
  const remove = (courseId: string, id = userId) =>
    request(server())
      .delete(path + '/items/' + courseId)
      .auth(token(id), { type: 'bearer' });
  const merge = (courseIds: string[]) =>
    request(server())
      .post(path + '/merge')
      .auth(token(userId), { type: 'bearer' })
      .send({ courseIds });
  const cartCount = () => db.cart.count({ where: { userId } });
  const itemCount = () => db.cartItem.count({ where: { cart: { userId } } });
  const enroll = (courseId: string) =>
    db.enrollment.create({ data: { courseId, userId } });

  it('Yêu cầu đăng nhập khi xem, thêm, xóa hoặc đồng bộ', async () => {
    await request(server()).get(path).expect(401);
    await request(server())
      .post(path + '/items')
      .send({ courseId: a })
      .expect(401);
    await request(server())
      .delete(path + '/items/' + a)
      .expect(401);
    await request(server())
      .post(path + '/merge')
      .send({ courseIds: [a] })
      .expect(401);
  });
  it('Xem giỏ rỗng không tạo bản ghi', async () => {
    expect((await get()).body.data).toMatchObject({
      items: [],
      totalItems: 0,
      availableItems: 0,
      summary: { totalAmount: '0' },
    });
    expect(await cartCount()).toBe(0);
  });
  it('Tạo giỏ lần đầu và dùng lại giỏ cho khóa tiếp theo', async () => {
    expect((await add(a).expect(200)).body.data).toEqual({
      courseId: a,
      added: true,
    });
    await add(b).expect(200);
    expect(await cartCount()).toBe(1);
    expect((await get()).body.data).toMatchObject({
      totalItems: 2,
      availableItems: 2,
      summary: { totalAmount: '478000' },
    });
  });
  it('Chỉ một trong 10 yêu cầu đồng thời thêm được cùng một khóa', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => add(a).expect(200)),
    );
    expect(results.filter((r) => r.body.data.added)).toHaveLength(1);
    expect(await cartCount()).toBe(1);
    expect(await itemCount()).toBe(1);
  });
  it('Thêm nhiều khóa đồng thời vẫn chỉ có một giỏ', async () => {
    await Promise.all([a, b, c].map((id) => add(id).expect(200)));
    expect(await cartCount()).toBe(1);
    expect(await itemCount()).toBe(3);
  });
  it.each([
    ['miễn phí', free, 400],
    ['đã gỡ', hidden, 404],
    ['đã xóa', deleted, 404],
    ['không tồn tại', randomUUID(), 404],
    ['có giá sai', invalid, 409],
  ] as const)('Không tạo giỏ khi thêm khóa %s', async (_, id, status) => {
    await add(id).expect(status);
    expect(await cartCount()).toBe(0);
  });
  it('Từ chối thêm khóa đã sở hữu', async () => {
    await enroll(a);
    await add(a).expect(409);
    expect(await cartCount()).toBe(0);
  });
  it('Không cho gửi giá hoặc mã tài khoản thay cho thông tin từ máy chủ', async () => {
    await request(server())
      .post(path + '/items')
      .auth(token(userId), { type: 'bearer' })
      .send({ courseId: a, userId: otherId, price: 1 })
      .expect(400);
    expect(await itemCount()).toBe(0);
  });
  it('Loại khóa đã ghi danh sau khi thêm khỏi tổng tiền', async () => {
    await add(a).expect(200);
    await add(b).expect(200);
    await enroll(a);
    const { data } = (await get()).body;
    expect(data).toMatchObject({
      totalItems: 2,
      availableItems: 1,
      summary: { totalAmount: '229000' },
    });
    expect(data.items).toContainEqual({
      courseId: a,
      isAvailable: false,
      unavailableReason: 'Bạn đã sở hữu khóa học này',
    });
  });
  it('Mỗi tài khoản chỉ xem và xóa được khóa trong giỏ của mình', async () => {
    await add(a).expect(200);
    expect((await get(otherId)).body.data.items).toEqual([]);
    expect((await remove(a, otherId).expect(200)).body.data.removed).toBe(
      false,
    );
    await add(a, otherId).expect(200);
    expect((await remove(a).expect(200)).body.data.removed).toBe(true);
    expect((await remove(a).expect(200)).body.data.removed).toBe(false);
    expect((await get(otherId)).body.data.totalItems).toBe(1);
  });
  it('Cho xóa khóa đã gỡ và loại khỏi tổng tiền trước khi xóa', async () => {
    await db.cart.create({
      data: {
        userId,
        items: { create: { courseId: hidden, priceAtAddition: 249000 } },
      },
    });
    expect((await get()).body.data).toMatchObject({
      totalItems: 1,
      availableItems: 0,
      summary: { totalAmount: '0' },
    });
    expect((await remove(hidden).expect(200)).body.data.removed).toBe(true);
  });
  it('Thêm trùng và đồng bộ lại đều giữ giá cũ, tính tổng theo giá hiện tại', async () => {
    await db.cart.create({
      data: {
        userId,
        items: { create: { courseId: a, priceAtAddition: 199000 } },
      },
    });
    expect((await add(a).expect(200)).body.data.added).toBe(false);
    const { data } = (await merge([a]).expect(200)).body;
    expect(data.cart).toMatchObject({
      items: [
        {
          priceAtAddition: '199000',
          hasPriceChanged: true,
          finalPrice: '249000',
        },
      ],
      summary: { totalAmount: '249000' },
    });
  });

  describe('Đồng bộ sau khi đăng nhập', () => {
    it.each([
      ['danh sách rỗng', []],
      ['mã trùng', [a, a]],
      ['mã sai định dạng', ['abc']],
      ['hơn 100 mã', Array.from({ length: 101 }, () => randomUUID())],
    ] as const)('Từ chối %s', async (_, ids) => {
      await merge([...ids]).expect(400);
      expect(await cartCount()).toBe(0);
    });
    it('Không tạo giỏ nếu toàn bộ khóa đều không hợp lệ', async () => {
      await enroll(c);
      const { data } = (
        await merge([c, hidden, invalid, free, deleted]).expect(200)
      ).body;
      expect(data).toMatchObject({
        addedCount: 0,
        duplicateCount: 0,
        cart: { totalItems: 0 },
      });
      expect(data.skippedItems).toHaveLength(5);
      expect(await cartCount()).toBe(0);
    });
    it('Giữ khóa có sẵn, phân biệt khóa trùng và khóa bị bỏ qua, cho phép gửi lại', async () => {
      await add(a).expect(200);
      await add(b).expect(200);
      const ids = [b, c, invalid, hidden];
      const { data } = (await merge(ids).expect(200)).body;
      expect(data).toMatchObject({
        addedCount: 1,
        duplicateCount: 1,
        cart: { totalItems: 3, summary: { totalAmount: '707000' } },
      });
      expect(data.skippedItems).toEqual([
        { courseId: invalid, reason: 'Giá khóa học hiện không hợp lệ' },
        { courseId: hidden, reason: 'Khóa học không còn khả dụng' },
      ]);
      expect((await merge(ids).expect(200)).body.data).toMatchObject({
        addedCount: 0,
        duplicateCount: 2,
      });
      expect(await itemCount()).toBe(3);
    });
    it('Đồng bộ hai lần đồng thời chỉ thêm mỗi khóa một lần', async () => {
      const results = await Promise.all([
        merge([a, b]).expect(200),
        merge([a, b]).expect(200),
      ]);
      expect(
        results.map((r) => r.body.data.addedCount as number).sort(),
      ).toEqual([0, 2]);
      expect(await cartCount()).toBe(1);
      expect(await itemCount()).toBe(2);
    });
  });
});
