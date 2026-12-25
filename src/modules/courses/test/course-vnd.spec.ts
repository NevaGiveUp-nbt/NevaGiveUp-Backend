import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateCourseDto } from '../dto/create-course.dto';
import { UpdateCourseDto } from '../dto/update-course.dto';
import { CoursesService } from '../courses.service';

// Chỉ kiểm tra đường ghi giá, không khởi động dịch vụ nền hay gửi thư.
jest.mock('@/cleanup/cleanup.service', () => ({}));
jest.mock('@/mail/mail.service', () => ({}));
jest.mock('@/course-validation/course-validation.service', () => ({}));
jest.mock('@/authorization/authorization.service', () => ({}));

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  skipMissingProperties: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

describe.each([
  ['tạo', CreateCourseDto],
  ['sửa', UpdateCourseDto],
] as const)('Giá VND khi %s khóa học', (_, metatype) => {
  const parse = (body: object) =>
    pipe.transform(body, { type: 'body', metatype });
  it.each([
    ['giá gốc lẻ', { price: 249000.5 }],
    ['giá bán lẻ gửi từ biểu mẫu', { discount: '100.75' }],
    ['giá gốc vượt 10 chữ số', { price: 10000000000 }],
    ['giá bán âm', { discount: -1 }],
  ] as const)('Từ chối %s', async (_, body) => {
    await expect(parse(body)).rejects.toThrow(BadRequestException);
  });
  it('Nhận giá nguyên đồng và giá trị 0 khi không giảm giá', async () => {
    await expect(
      parse({ price: '249000', discount: '0' }),
    ).resolves.toMatchObject({ price: 249000, discount: 0 });
  });
});

describe('Quy tắc giá khi tạo khóa học', () => {
  function create(fields: Partial<CreateCourseDto>) {
    const prisma = {
      course: { findUnique: async () => null },
      category: { findFirst: async () => ({ _count: { children: 0 } }) },
      $transaction: async (fn: (tx: object) => Promise<unknown>) =>
        fn({ course: { create: async ({ data }: { data: object }) => data } }),
    };
    const service = Object.create(CoursesService.prototype) as CoursesService;
    Object.assign(service, { prisma });
    return service.create(
      Object.assign(
        new CreateCourseDto(),
        { title: 'Kiểm thử giá', tags: [], courseType: 'PAID' },
        fields,
      ),
    );
  }
  it('Cho phép bỏ trống giá bán sau giảm khi đã có giá gốc', async () => {
    await expect(create({ price: 249000 })).resolves.toMatchObject({
      price: 249000,
    });
  });
  it('Từ chối khóa trả phí thiếu giá gốc', async () => {
    await expect(create({ discount: 0 })).rejects.toThrow(BadRequestException);
  });
  it('Cho phép khóa miễn phí có giá bằng 0', async () => {
    await expect(
      create({ courseType: 'FREE', price: 0, discount: 0 }),
    ).resolves.toMatchObject({ price: 0, discount: 0 });
  });
});
