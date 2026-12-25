import { ArrayMaxSize, ArrayUnique, IsArray, IsDefined, IsUUID } from "class-validator";


//API này phục vụ Guest Cart Khi người dùng chưa đăng nhập, frontend lấy danh sách ID trong localStorage rồi gửi về backend
export class PreviewCartDto {
    @IsDefined({message:"Vui lòng cung cấp danh sách khóa học"})
    @IsArray({message:"Danh sách khóa học phải là mảng"})
    @ArrayMaxSize(100,{message:"Giỏ hàng chỉ được chứa tối đa 100 khóa học"})
    @ArrayUnique({message:"Danh sách khóa học bị trùng"})
    @IsUUID('4',{each: true, message:"Danh sách chứa mã khóa học không hợp lệ"})
    courseIds!: string[];
}