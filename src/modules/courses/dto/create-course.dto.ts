import { CourseType, Level } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  IsBoolean,
  IsDecimal,
  IsEnum,
  ValidateIf,
  Max,
  IsArray,
  IsUrl,
  IsInt,
} from 'class-validator';
import { MinLines } from './min-lines.validator';

export class CreateCourseDto {
  @IsString({ message: 'Tiêu đề phải là chuỗi' })
  @IsNotEmpty({ message: 'Tiêu đề không được để trống' })
  title!: string;

  @IsString({ message: 'Giới thiệu không được để trống' })
  @IsNotEmpty({ message: 'Giới thiệu không được để trống' })
  introduction!: string;

  @IsString({ message: 'Mục tiêu khóa học không được để trống' })
  @IsNotEmpty({ message: 'Mục tiêu khóa học không được để trống' })
  @MinLines(4, {
    message: 'Cần nhập ít nhất 4 mục tiêu (mỗi dòng là một mục tiêu)',
  })
  learningOutcomes!: string;

  @IsOptional()
  @IsString({ message: 'Yêu cầu khóa học phải là chuỗi' })
  @IsNotEmpty({ message: 'Yêu cầu khóa học không được để trống' })
  requirements?: string;

  @IsOptional()
  @IsUrl({}, { message: 'Link tài nguyên không đúng định dạng' })
  @IsNotEmpty({ message: 'Link tài nguyên không được để trống' })
  resources?: string;

  @Transform(({ value }) =>
    value !== '' && value !== undefined && value !== null ? Number(value) : 0,
  )
  @IsOptional()
  @IsInt({
    message: 'Giá gốc phải là số nguyên đồng',
  })
  @Min(0, {
    message: 'Giá gốc không được nhỏ hơn 0',
  })
  @Max(9_999_999_999, {
    message: 'Giá gốc vượt giới hạn cho phép',
  })
  price!: number;

  @Transform(({ value }) =>
    value !== '' && value !== undefined && value !== null ? Number(value) : 0,
  )
  @IsOptional()
  @IsInt({
    message: 'Giá bán sau giảm phải là số nguyên đồng',
  })
  @Min(0, {
    message: 'Giá bán sau giảm không được nhỏ hơn 0',
  })
  @Max(9_999_999_999, { //Decimal @db.Decimal(12, 2)
    message: 'Giá bán sau giảm vượt giới hạn cho phép',
  })
  discount!: number;

  @IsArray({ message: 'Tags phải là một mảng' })
  @IsNumber({}, { each: true, message: 'Mỗi Tag phải có định dạng số' })
  @IsNotEmpty({ message: 'Tag không được để trống' })
  tags!: number[];

  @IsNumber()
  @IsNotEmpty({ message: 'Danh mục không được để trống' })
  categoryId!: number;

  @IsEnum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED'], {
    message:
      'Cấp độ phải là một trong các giá trị: BEGINNER, INTERMEDIATE, ADVANCED',
  })
  @IsNotEmpty({ message: 'Cấp độ không được để trống' })
  level!: Level;

  @IsEnum(['FREE', 'PAID'], {
    message: 'Loại khóa học phải là một trong các giá trị: FREE, PAID',
  })
  @IsNotEmpty({ message: 'Loại khóa học không được để trống' })
  courseType!: CourseType;

  @IsString({ message: 'Ảnh đại diện phải là chuỗi' })
  @IsOptional()
  thumbnail?: string;

  @IsString()
  @IsOptional()
  thumbnail_publicID?: string;

  @IsString({ message: 'ID của giảng viên phải là chuỗi' })
  @IsNotEmpty({ message: 'ID của giảng viên không được để trống' })
  instructorId!: string;
}
