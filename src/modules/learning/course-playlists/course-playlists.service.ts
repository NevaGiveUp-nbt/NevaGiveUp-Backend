import { MediaService } from '@/media/media.service';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateCoursePlaylistDto } from './dto/create-course-playlist.dto';
import { UpdateCoursePlaylistDto } from './dto/update-course-playlist.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { CoursePlaylistPaginationDto, QueryCoursePlaylistDto } from './dto/query-course-playlist.dto';
import { AuthorizationService } from '@/authorization/authorization.service';
import { CourseStatus, Prisma } from '@prisma/client';
import { CleanupService } from '@/cleanup/cleanup.service';

const newestItems: Prisma.CoursePlaylistItemOrderByWithRelationInput[] = [
  { addedAt: 'desc' },
  { enrollmentId: 'desc' },
];

@Injectable()
export class CoursePlaylistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly mediaService: MediaService,
    private readonly cleanupService: CleanupService,
  ) { }

  async getCoverUploadSignature(userId: string) {
    await this.assertStudent(userId);
    return this.mediaService.getUploadSignature('course-playlists');
  }

  private async assertStudent(userId: string) {
    const student = await this.authorization.hasRole(userId, 'STUDENT');
    if (!student) throw new ForbiddenException("Chỉ học viên mới được quản lý danh sách phát")
  }

  private validateThumbnail({ thumbnail, thumbnailPublicId }: UpdateCoursePlaylistDto) {
    if (thumbnail === undefined && thumbnailPublicId === undefined) return;
    if (thumbnail === null && thumbnailPublicId === null) return;
    if (!thumbnail?.trim() || !thumbnailPublicId?.trim()) {
      throw new BadRequestException('Vui lòng gửi cả thumbnail và thumbnailPublicId, hoặc đặt cả hai là null để gỡ ảnh.');
    }
  }

  private visibleItems(userId: string): Prisma.CoursePlaylistItemWhereInput {
    return {
      enrollment: {
        userId,
        course: {
          deletedAt: null,
          status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] },
        },
      },
    };
  }

  private playlistSelect(userId: string) {
    const where = this.visibleItems(userId);

    return {
      id: true,
      title: true,
      description: true,
      thumbnail: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { items: { where } } },
      items: {
        where: {
          ...where, enrollment: {
            userId,
            course: {
              deletedAt: null,
              status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] },
              thumbnail: { not: null },
            },
          }
        },
        orderBy: newestItems,
        take: 1,
        select: {
          enrollment: { select: { course: { select: { thumbnail: true } } } },
        },
      },
    } satisfies Prisma.CoursePlaylistSelect;
  }

  private toPlaylist(row: Prisma.CoursePlaylistGetPayload<{
    select: ReturnType<CoursePlaylistsService['playlistSelect']>
  }>) {
    const { _count, items, ...playlist } = row;
    return {
      ...playlist,
      thumbnail: playlist.thumbnail ?? items[0]?.enrollment?.course?.thumbnail ?? null, //lấy ảnh dự phòng, nếu thumbnail của playlist không có thì lấy của khóa học đầu tiên
      courseCount: _count.items,

    }
  }

  async create(userId: string, createCoursePlaylistDto: CreateCoursePlaylistDto) {
    const { title, description, thumbnail, thumbnailPublicId, initialCourseId } = createCoursePlaylistDto;

    //check student
    await this.assertStudent(userId);

    this.validateThumbnail(createCoursePlaylistDto);

    let enrollmentId: string | undefined;
    if (initialCourseId) {
      const enrollment = await this.prisma.enrollment.findFirst({
        where: {
          userId,
          courseId: initialCourseId,
          course: {
            deletedAt: null,
            status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] }
          }
        },
        select: { id: true }
      })
      if (!enrollment) throw new BadRequestException("Bạn chưa ghi danh hoặc khóa học không còn truy cập được");
      enrollmentId = enrollment.id;
    }

    //create playlist
    const row = await this.prisma.coursePlaylist.create({
      data: {
        userId,
        title,
        description,
        thumbnail,
        thumbnailPublicId,
        items: enrollmentId ? { create: { enrollmentId } } : undefined
      },
      select: this.playlistSelect(userId)
    })

    return this.toPlaylist(row)
  }

  async findAll(userId: string, queryCoursePlaylistDto: QueryCoursePlaylistDto) {
    const { page, limit, sortBy, sortOrder } = queryCoursePlaylistDto;
    //check student
    await this.assertStudent(userId);

    const search = queryCoursePlaylistDto.search?.trim();
    const where: Prisma.CoursePlaylistWhereInput = {
      userId,
      ...(search && { title: { contains: search, mode: "insensitive" } })
    }

    //find playlist
    const [row, totalItems] = await Promise.all([
      this.prisma.coursePlaylist.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        take: limit,
        skip: (page - 1) * limit,
        select: this.playlistSelect(userId)
      }),
      this.prisma.coursePlaylist.count({ where })
    ])

    return {
      playlists: row.map((row) => this.toPlaylist(row)),
      totalItems,
      totalPages: Math.ceil(totalItems / limit)
    }
  }

  async findOne(userId: string, id: string, query: CoursePlaylistPaginationDto) {
    await this.assertStudent(userId);

    const { page, limit } = query;

    const row = await this.prisma.coursePlaylist.findUnique({
      where: { id, userId },
      select: this.playlistSelect(userId)
    })

    if (!row) throw new NotFoundException("Không tìm thấy danh sách phát")

    const items = await this.prisma.coursePlaylistItem.findMany({
      where: { playlistId: id, ...this.visibleItems(userId) },
      orderBy: newestItems,
      skip: (page - 1) * limit,
      take: limit,
      select: {
        addedAt: true,
        enrollment: {
          select: {
            status: true,
            progress: true,
            course: {
              select: {
                id: true,
                title: true,
                slug: true,
                thumbnail: true,
                instructor: {
                  select: {
                    id: true,
                    name: true,
                    avatar: true
                  }
                }
              }
            }
          }
        }
      }
    })

    const playlist = this.toPlaylist(row);
    return {
      playlist,
      courses: items.map(({ addedAt, enrollment }) => {
        const { id: courseId, ...course } = enrollment.course;
        return {
          ...course,
          courseId,
          addedAt,
          enrollmentStatus: enrollment.status,
          progress: enrollment.progress
        }
      }),
      totalItems: playlist.courseCount,
      totalPages: Math.ceil(playlist.courseCount / limit)
    }
  }

  async update(userId: string, id: string, updateCoursePlaylistDto: UpdateCoursePlaylistDto) {
    await this.assertStudent(userId);
    this.validateThumbnail(updateCoursePlaylistDto);
    const { title, description, thumbnail, thumbnailPublicId } = updateCoursePlaylistDto;
    const p = await this.prisma.coursePlaylist.findUnique({
      where: {
        id,
        userId
      },
      select: {
        thumbnailPublicId: true,
      }
    })
    if (!p) throw new NotFoundException("Không tìm thấy danh sách phát");
    try {
      const row = await this.prisma.coursePlaylist.update({
        where: { id, userId },
        data: { title, description, thumbnail, thumbnailPublicId },
        select: this.playlistSelect(userId),
      });

      //xóa ảnh cũ nếu user thay ảnh mới
      if (
        p.thumbnailPublicId &&
        p.thumbnailPublicId !== thumbnailPublicId
      ) {
        await this.cleanupService.addCloudinaryCleanupJob([
          p.thumbnailPublicId,
        ]);
      }
      return this.toPlaylist(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Không tìm thấy danh sách phát');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string) {
    await this.assertStudent(userId);

    const p = await this.prisma.coursePlaylist.findUnique({
      where: {
        id,
        userId
      },
      select: {
        thumbnailPublicId: true,
      }
    })
    if(!p) throw new NotFoundException('Không tìm thấy danh sách phát');
    const result = await this.prisma.coursePlaylist.deleteMany({
      where: { id, userId },
    });
    if (result.count === 0) {
      throw new NotFoundException('Không tìm thấy danh sách phát');
    }

    if (p.thumbnailPublicId) {
      this.cleanupService.addCloudinaryCleanupJob([
        p.thumbnailPublicId,
      ]);
    }

    return { id };
  }

  async addCourseToPlaylist(userId: string, playlistId: string, courseIds: string[]) {
    await this.assertStudent(userId);

    const selectIds = [... new Set(courseIds)];

    return this.prisma.$transaction(async (tx) => {
      const playlist = await tx.coursePlaylist.findUnique({
        where: { id: playlistId, userId },
        select: { id: true }
      })

      if (!playlist) throw new NotFoundException("Không tìm thấy danh sách phát");

      const enrollments = await tx.enrollment.findMany({
        where: {
          userId,
          courseId: { in: selectIds },
          course: {
            deletedAt: null,
            status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] },
          }
        },
        select: { id: true }
      })

      if (enrollments.length !== selectIds.length) throw new BadRequestException("Có khóa học bạn chưa ghi danh hoặc không còn truy cập được");
      const result = await tx.coursePlaylistItem.createMany({
        data: enrollments.map(({ id }) => ({
          playlistId,
          enrollmentId: id
        })),
        skipDuplicates: true
      })

      if (result.count > 0) {
        await tx.coursePlaylist.update({
          where: { id: playlistId, userId },
          data: {
            updatedAt: new Date()
          }
        })
      }
      return { addedCount: result.count }
    })
  }

  //xóa khóa học ra khỏi playlist
  async removeCourseFromPlaylist(userId: string, playlistId: string, courseId: string) {
    await this.assertStudent(userId);

    return this.prisma.$transaction(async (tx) => {
      const playlist = await tx.coursePlaylist.findUnique({
        where: { id: playlistId, userId },
        select: { id: true }
      })

      if (!playlist) throw new NotFoundException("Không tìm thấy danh sách phát");

      const result = await tx.coursePlaylistItem.deleteMany({
        where: {
          playlistId,
          enrollment: { userId, courseId }
        }
      })

      if (result.count > 0) {
        await tx.coursePlaylist.update({
          where: { id: playlistId, userId },
          data: { updatedAt: new Date() }
        })
      }
      return { removedCount: result.count }
    })
  }

  async saveCourseToManyPlaylists(userId: string, courseId: string, playlistIds: string[]) {
    await this.assertStudent(userId);

    const selectIds = [...new Set(playlistIds)];

    return this.prisma.$transaction(async (tx) => {
      const enrollment = await tx.enrollment.findFirst({
        where: {
          userId,
          courseId,
          course: {
            deletedAt: null,
            status: { in: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] }
          }
        },
        select: { id: true }
      })
      if (!enrollment) throw new BadRequestException("Bạn chưa ghi danh hoặc khóa học không còn truy cập được");

      const ownedCount = await tx.coursePlaylist.count({
        where: { userId, id: { in: selectIds } }
      })

      if (ownedCount !== selectIds.length) {
        throw new NotFoundException("Không tìm thấy một hoặc nhiều danh sách phát");
      }

      const addedItems = await tx.coursePlaylistItem.createManyAndReturn({
        data: selectIds.map((playlistId) => ({
          playlistId,
          enrollmentId: enrollment.id
        })),
        skipDuplicates: true,
        select: { playlistId: true }
      })

      if (addedItems.length > 0) {
        await tx.coursePlaylist.updateMany({
          where: {
            userId,
            id: { in: addedItems.map((item) => item.playlistId) }
          },
          data: { updatedAt: new Date() }
        })
      }
      return { addedCount: addedItems.length }
    })
  }
}
