import { IsDefined, IsUUID } from 'class-validator';

export class CreateOrderDto {
  @IsDefined({
    message: 'Vui lòng cung cấp mã khóa học',
  })
  @IsUUID('4', {
    message: 'Mã khóa học không hợp lệ',
  })
  courseId!: string;
}
