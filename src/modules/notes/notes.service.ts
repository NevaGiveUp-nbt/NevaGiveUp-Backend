import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateNoteDto } from './dto/create-note.dto';
import { UpdateNoteDto } from './dto/update-note.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { LessonAccessService } from '../lessons/lessons-access.service';
import { CourseStatus, Prisma } from '@prisma/client';
import { NOTE_CONTENT_MAX_LENGTH, NOTE_DEFAULT_LIMIT, NOTE_MAX_LIMIT } from './notes.constants';
import { QueryNoteDto } from './dto/query-note.dto';

const noteSelect = {
  id: true,
  content: true,
  videoTimestamp: true,
  lessonId: true,
  createdAt: true,
  updatedAt: true,
  lesson: {
    select: {
      id: true,
      title: true,
      order: true,
      section: { select: { id: true, title: true, order: true } },
    },
  },
} satisfies Prisma.NoteSelect;
@Injectable()
export class NotesService {
  constructor(
    private prisma: PrismaService,
    private readonly lessonAccessService: LessonAccessService
  ) { }

  private async getEnrolledCourse(userId: string, slug: string) {
    const course = await this.prisma.course.findUnique({
      where: {
        slug,
        status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] },
        deletedAt: null
      },

      select: { id: true }
    })

    if (!course) throw new NotFoundException("Không tìm thấy khóa học");

    await this.lessonAccessService.assertEnrollment(userId, course.id);

    return course;

  }

  //vì app có skipMissingProperties: true nên vài field thiếu/null sẽ lọt qua dto nên phải validate trong service lại
  private nomalizeContent(raw: unknown): string {
    const content = typeof raw === 'string' ? raw.trim() : '';
    if (!content) throw new BadRequestException("Nội dung ghi chú không được để trống");

    if (content.length > NOTE_CONTENT_MAX_LENGTH) throw new BadRequestException(`Nội dung ghi chú tối đa ${NOTE_CONTENT_MAX_LENGTH} ký tự`);

    return content;
  }

  async create(userId: string, slug: string, createNoteDto: CreateNoteDto) {
    const content = this.nomalizeContent(createNoteDto.content);

    //ghi chú cấp khóa học
    if (createNoteDto.lessonId == null) {
      if (createNoteDto.videoTimestamp != null) {
        throw new BadRequestException("Chỉ ghi chú của bài học mới có mốc thời gian");
      }
      const course = await this.getEnrolledCourse(userId, slug);
      return this.prisma.note.create({
        data: {
          userId,
          courseId: course.id,
          content
        },
        select: noteSelect
      })
    }

    //ghi chú cấp bài học: đã enroll + bài học phải thuộc khóa học đó + chưa bị xóa
    const { course, lesson } = await this.lessonAccessService.assertLessonInEnrolledCourse(userId, slug, createNoteDto.lessonId);

    //giống saveLessonProgress
    let videoTimestamp: number | null = createNoteDto.videoTimestamp ?? null;
    if (videoTimestamp !== null && lesson.duration !== null) {
      videoTimestamp = Math.min(videoTimestamp, lesson.duration);
    }
    return this.prisma.note.create({
      data: {
        userId,
        courseId: course.id,
        lessonId: lesson.id,
        content,
        videoTimestamp
      },
      select: noteSelect
    })

  }

  async findAll(userId: string, slug: string, query: QueryNoteDto) {
    const course = await this.getEnrolledCourse(userId, slug);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(Math.max(1, query.limit ?? NOTE_DEFAULT_LIMIT), NOTE_MAX_LIMIT)

    const { lessonId, scope } = query;
    const lessonFilter: Prisma.NoteWhereInput =
      lessonId !== undefined ?
        { lessonId } :
        scope === 'course' ?
          { lessonId: null } :
          scope === 'lessons' ?
            { lessonId: { not: null } } : {};

    const where: Prisma.NoteWhereInput = {
      userId,
      courseId: course.id,
      ...lessonFilter,
      //ẩn ghi chú của bài/chương đã bị xóa mềm
      OR: [
        { lessonId: null },
        {
          lesson: {
            deletedAt: null,
            section: { deletedAt: null }
          }
        }
      ]
    }

    const byTimestamp: Prisma.NoteOrderByWithRelationInput[] = [
      { videoTimestamp: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'asc' }
    ]

    // - scope=lessons: theo cấu trúc khóa học (chương → bài → mốc video) để FE gom nhóm
    // - còn lại: mới nhất trước
    const orderBy: Prisma.NoteOrderByWithRelationInput[] =
      lessonId !== undefined ?
        byTimestamp
        :
        scope === 'lessons' ?
          [
            { lesson: { section: { order: 'asc' } } },
            { lesson: { order: 'asc' } },
            { lessonId: 'asc' },
            ...byTimestamp
          ] :
          [{ createdAt: 'desc' }]

    const [items, totalItems] = await Promise.all([
      this.prisma.note.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        select: noteSelect
      }),
      this.prisma.note.count({ where })
    ])
    return {
      items,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    }
  }

  findOne(id: number) {
    return `This action returns a #${id} note`;
  }

  async update(userId: string, slug: string, noteId: number, dto: UpdateNoteDto) {
    const course = await this.getEnrolledCourse(userId, slug);
    const content = this.nomalizeContent(dto.content);

    //lọc ng dùng theo userId: note của người khác báo 404
    const note = await this.prisma.note.findUnique({
      where: {
        id: noteId,
        userId,
        courseId: course.id
      },
      select: noteSelect
    })
    if (!note) throw new NotFoundException("Không tìm thấy ghi chú");

    return this.prisma.note.update({
      where: { id: noteId },
      data: {
        content,
      },
      select: noteSelect
    })
  }

  async remove(userId: string, slug: string, noteId: number) {
    const course = await this.getEnrolledCourse(userId, slug);

    const note = await this.prisma.note.findUnique({
      where: {
        id: noteId,
        userId,
        courseId: course.id
      },
      select: { id: true }
    })
    if (!note) throw new NotFoundException("Không tìm thấy ghi chú");

    await this.prisma.note.delete({
      where: {
        id: note.id
      }
    })

    return { id: note.id }

  }
}
