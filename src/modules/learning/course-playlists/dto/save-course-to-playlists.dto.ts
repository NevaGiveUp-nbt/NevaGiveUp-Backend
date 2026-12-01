import { ArrayNotEmpty, IsArray, IsDefined, IsUUID } from 'class-validator';

export class SaveCourseToPlaylistsDto {
  @IsDefined({ message: 'Vui lòng chọn danh sách phát' })
  @IsArray({ message: 'playlistIds phải là một mảng' })
  @ArrayNotEmpty({ message: 'Vui lòng chọn ít nhất một danh sách phát' })
  @IsUUID('all', { each: true, message: 'Mã danh sách phát không hợp lệ' })
  playlistIds!: string[];
}