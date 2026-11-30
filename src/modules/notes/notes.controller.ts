import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { NotesService } from './notes.service';
import { CreateNoteDto } from './dto/create-note.dto';
import { UpdateNoteDto } from './dto/update-note.dto';
import { ResponseMessage } from '@/decorator/responseMessage.decorator';
import { CurrentUser } from '@/decorator/current-user.decorator';
import type { AuthUser } from '@/auth/interfaces/auth-user.interface';
import { QueryNoteDto } from './dto/query-note.dto';

@Controller('learning/courses/:slug/notes')
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Post()
  @ResponseMessage('Tạo ghi chú thành công')
  create(@CurrentUser() user: AuthUser, @Param('slug') slug: string, @Body() createNoteDto: CreateNoteDto) {
    return this.notesService.create(user.id, slug, createNoteDto);
  }

  @Get()
  @ResponseMessage('Lấy danh sách ghi chú thành công')
  findAll(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Query() query: QueryNoteDto
  ) {
    return this.notesService.findAll(user.id, slug, query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.notesService.findOne(+id);
  }

  @Patch(':id')
  @ResponseMessage("Cập nhật ghi chú thành công")
  update(@CurrentUser() user: AuthUser, @Param("slug") slug: string, @Param('id', ParseIntPipe) id: number, @Body() updateNoteDto: UpdateNoteDto) {
    return this.notesService.update(user.id, slug, id, updateNoteDto);
  }

  @Delete(':id')
  @ResponseMessage("Xóa ghi chú thành công")
  remove(@CurrentUser() user: AuthUser, @Param("slug") slug: string, @Param('id', ParseIntPipe) id: number) {
    return this.notesService.remove(user.id, slug, id);
  }
}
