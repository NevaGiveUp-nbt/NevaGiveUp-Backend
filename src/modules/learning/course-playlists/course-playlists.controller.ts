import { CurrentUser } from '@/decorator/current-user.decorator';
import type { AuthUser } from '@/auth/interfaces/auth-user.interface';
import { CoursePlaylistPaginationDto, QueryCoursePlaylistDto } from './dto/query-course-playlist.dto';
import { Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseUUIDPipe } from '@nestjs/common';
import { CoursePlaylistsService } from './course-playlists.service';
import { CreateCoursePlaylistDto } from './dto/create-course-playlist.dto';
import { UpdateCoursePlaylistDto } from './dto/update-course-playlist.dto';
import { AddCoursePlaylistDto } from './dto/add-course-playlist.dto';
import { SaveCourseToPlaylistsDto } from './dto/save-course-to-playlists.dto';

@Controller('course-playlists')
export class CoursePlaylistsController {
  constructor(private readonly coursePlaylistsService: CoursePlaylistsService) { }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() createCoursePlaylistDto: CreateCoursePlaylistDto) {
    return this.coursePlaylistsService.create(user.id, createCoursePlaylistDto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryCoursePlaylistDto) {
    return this.coursePlaylistsService.findAll(user.id, query);
  }

  @Get('thumbnail/signature')
  getCoverUploadSignature(@CurrentUser() user: AuthUser) {
    return this.coursePlaylistsService.getCoverUploadSignature(user.id);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: CoursePlaylistPaginationDto) {
    return this.coursePlaylistsService.findOne(user.id, id, query);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() updateCoursePlaylistDto: UpdateCoursePlaylistDto) {
    return this.coursePlaylistsService.update(user.id, id, updateCoursePlaylistDto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.coursePlaylistsService.remove(user.id, id);
  }

  @Post(':id/items')
  addCourseToPlaylist(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) playlistId: string,
    @Body() dto: AddCoursePlaylistDto
  ) {
    return this.coursePlaylistsService.addCourseToPlaylist(user.id, playlistId, dto.courseIds)
  }

  @Delete(':id/items/:courseId')
  removeCourseFromPlaylist(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) playlistId: string,
    @Param('courseId', ParseUUIDPipe) courseId: string,
  ) {
    return this.coursePlaylistsService.removeCourseFromPlaylist(
      user.id,
      playlistId,
      courseId,
    );
  }

  @Post('courses/:courseId/save')
  saveCourseToPlaylists(
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Body() dto: SaveCourseToPlaylistsDto,
  ) {
    return this.coursePlaylistsService.saveCourseToManyPlaylists(
      user.id,
      courseId,
      dto.playlistIds,
    );
  }
}
