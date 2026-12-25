import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsDefined, IsObject, IsUUID, Matches, ValidateNested } from "class-validator";

export class CheckoutItemDto {
    @IsDefined({ message: "Vui lòng cung cấp mã khóa học" })
    @IsUUID('4', { message: "Mã khóa học không hợp lệ" })
    courseId!: string;

    @IsDefined({ message: "Vui lòng cung cấp giá khóa học đã xác nhận" })
    @Matches(/^[1-9]\d{0,9}$/, { message: "Giá khóa học phải là số nguyên dương hợp lệ" })
    expectedPrice!: string;
}

export class CheckoutCartDto {
    @IsDefined({ message: "Vui lòng cung cấp danh sách khóa học" })
    @IsArray({ message: "Danh sách khóa học phải là một mảng" })
    @ArrayNotEmpty({ message: "Vui lòng chọn ít nhất 1 khóa học" })
    @ArrayMaxSize(100, { message: "Mỗi lần thanh toán tối đa 100 khóa học" })
    @ArrayUnique((item: CheckoutItemDto) => item?.courseId, { message: "Danh sách thanh toán có khóa học bị trùng" })
    @IsObject({ each: true, message: 'Thông tin khóa học không hợp lệ' })
    @ValidateNested({ each: true })
    @Type(() => CheckoutItemDto)
    items!: CheckoutItemDto[];

}