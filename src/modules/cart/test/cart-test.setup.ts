import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe } from '@jest/globals';
import {
  INestApplication,
  ModuleMetadata,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '@/auth/passport/jwt-auth.guard';
import { JwtStrategy } from '@/auth/passport/jwt.strategy';
import { TransformInterceptor } from '@/core/transform.interceptor';
import { PrismaService } from '@/prisma/prisma.service';
import { CartModule } from '../cart.module';

const url = process.env.PAYMENT_TEST_DATABASE_URL;
if (url) {
  const { hostname, pathname } = new URL(url);
  if (
    !['127.0.0.1', 'localhost'].includes(hostname) ||
    decodeURIComponent(pathname) !== '/nevagiveup - test'
  ) {
    throw new Error(
      'Chỉ chạy kiểm thử giỏ hàng trên cơ sở dữ liệu cục bộ nevagiveup - test.',
    );
  }
}

export function describeCart(name: string, suite: () => void) {
  (url ? describe : describe.skip)(name, suite);
}

export function setupCartTest(
  extra: Pick<ModuleMetadata, 'controllers' | 'providers'> = {},
) {
  let app: INestApplication<Server>;
  const config = new ConfigService({
    DATABASE_URL: url,
    JWT_SECRET: randomUUID(),
    SEPAY_WEBHOOK_SECRET: randomUUID(),
    SEPAY_BANK_ACCOUNT: '000000',
    SEPAY_BANK_CODE: 'TEST',
  });
  const db = new PrismaService(config);
  const instructorId = randomUUID();
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    free = randomUUID(),
    hidden = randomUUID(),
    deleted = randomUUID(),
    invalid = randomUUID();
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CartModule],
      controllers: extra.controllers,
      providers: [
        ...(extra.providers ?? []),
        JwtStrategy,
        { provide: ConfigService, useValue: config },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    const reflector = app.get(Reflector);
    app.useGlobalGuards(new JwtAuthGuard(reflector));
    app.useGlobalInterceptors(new TransformInterceptor(reflector));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        skipMissingProperties: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    await db.user.create({
      data: {
        id: instructorId,
        name: 'Giảng viên thử nghiệm',
        email: instructorId + '@example.test',
      },
    });
    const category = await db.category.create({
      data: { name: 'Kiểm thử giỏ hàng', slug: instructorId },
    });
    const base = (id: string) => ({
      id,
      slug: id,
      title: 'Khóa học ' + id,
      instructorId,
      categoryId: category.id,
      price: 399000,
      discount: 249000,
      status: 'PUBLISHED' as const,
      courseType: 'PAID' as const,
    });
    await db.course.createMany({
      data: [
        base(a),
        { ...base(b), price: 839000, discount: 229000 },
        { ...base(c), discount: 229000 },
        { ...base(free), courseType: 'FREE', price: 0, discount: 0 },
        { ...base(hidden), status: 'UNPUBLISHED' },
        { ...base(deleted), deletedAt: new Date() },
        { ...base(invalid), discount: 500000 },
      ],
    });
  });

  afterAll(async () => {
    await app?.close();
    try {
      if (process.env.KEEP_TEST_DATA !== 'true') {
        await db.course.deleteMany({ where: { instructorId } });
        await db.category.deleteMany({ where: { slug: instructorId } });
        await db.user.deleteMany({ where: { id: instructorId } });
      }
    } finally {
      await db.$disconnect();
    }
  });

  const jwt = new JwtService({
    secret: config.getOrThrow<string>('JWT_SECRET'),
  });
  return {
    db,
    a,
    b,
    c,
    free,
    hidden,
    deleted,
    invalid,
    webhookSecret: config.getOrThrow<string>('SEPAY_WEBHOOK_SECRET'),
    server: () => app.getHttpServer(),
    token: (userId: string) => jwt.sign({ sub: userId }),
  };
}
