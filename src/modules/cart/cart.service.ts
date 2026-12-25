import { PrismaService } from '@/prisma/prisma.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PreviewCartDto } from './dto/preview-cart.dto';
import { calculateCartSummary, calculateCoursePricing } from '@/helpers/CoursePricing.util';
import { CourseStatus, CourseType, Prisma } from '@prisma/client';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { MergeCartDto } from './dto/merge-cart.dto';

type CartEntry = {
    courseId: string,
    priceAtAddition?: Prisma.Decimal
}
@Injectable()
export class CartService {
    constructor(private readonly prisma: PrismaService) { }
    //logic get cart dùng chung cho 2 api: preview của guest và getCart của student
    private async buildCartResponse(entries: CartEntry[], userId?: string) {
        const courseIds = entries.map((e) => e.courseId);
        //xử lý giỏ rỗng
        if (courseIds.length === 0) {
            return {
                totalItems: 0,
                availableItems: 0,
                items: [],
                summary: calculateCartSummary([])
            }
        }
        //kiểm tra enroll nếu có user
        const enrollments = userId ? await this.prisma.enrollment.findMany({
            where: {
                userId,
                courseId: {
                    in: courseIds
                }
            },
            select: {
                courseId: true
            }
        }) : [];

        const enrollmentCourseIds = new Set(enrollments.map((i) => i.courseId))

        //lấy tất cả các khóa học hợp lệ
        const courses = await this.prisma.course.findMany({
            where: {
                id: {
                    in: courseIds
                },
                deletedAt: null,
                status: CourseStatus.PUBLISHED,
                courseType: CourseType.PAID
            },
            select: {
                id: true,
                title: true,
                slug: true,
                thumbnail: true,
                price: true,
                discount: true,
                level: true,
                averageRating: true,
                reviewCount: true,
                instructor: {
                    select: {
                        name: true
                    }
                }
            }
        })

        //tạo map
        const courseMap = new Map(courses.map((c) => [c.id, c]));
        //duyệt map
        const items = entries.map((e) => {
            const { courseId, priceAtAddition } = e;
            const course = courseMap.get(courseId);

            if (!course) {
                return {
                    courseId,
                    isAvailable: false as const,
                    unavailableReason: 'Khóa học không còn khả dụng',
                }
            }
            if (enrollmentCourseIds.has(courseId)) {
                return {
                    courseId,
                    isAvailable: false as const,
                    unavailableReason: 'Bạn đã sở hữu khóa học này',
                };
            }
            try {
                //tính giá khóa học
                const pricing = calculateCoursePricing(course.price, course.discount)
                return {
                    courseId: course.id,
                    title: course.title,
                    slug: course.slug,
                    thumbnail: course.thumbnail,
                    instructorName: course.instructor.name,
                    averageRating: course.averageRating,
                    reviewCount: course.reviewCount,
                    level: course.level,
                    ...pricing,

                    ...(priceAtAddition !== undefined && {
                        priceAtAddition,
                        hasPriceChanged: !priceAtAddition.equals(pricing.finalPrice)
                    }),

                    isAvailable: true as const,
                    unavailableReason: null
                }
            }
            catch (e: unknown) {
                if (e instanceof ConflictException) {
                    return {
                        courseId,
                        isAvailable: false as const,
                        unavailableReason: "Giá khóa học hiện không hợp lệ"
                    };
                }
                throw e;
            }
        })
        //filter khóa học hợp lệ (isAvailable === true)
        const availableItems = items.filter((item) => item.isAvailable);
        //tính tổng giỏ hàng
        const summary = calculateCartSummary(availableItems);
        return {
            totalItems: items.length,
            availableItems: availableItems.length,
            items,
            summary,
        }
    }
    async preview(dto: PreviewCartDto) {
        const entries: CartEntry[] = dto.courseIds.map((e) => ({ courseId: e }))

        return await this.buildCartResponse(entries)
    }

    async getCartForStudent(userId: string) {
        const entries = await this.prisma.cartItem.findMany({
            where: {
                cart: {
                    userId
                }
            },
            select: {
                courseId: true,
                priceAtAddition: true
            },
            orderBy: [
                {
                    createdAt: 'desc'
                },
                {
                    id: "desc"
                }
            ]
        })
        return await this.buildCartResponse(entries, userId)
    }

    async addItemToCart(userId: string, dto: AddCartItemDto) {
        const { courseId } = dto;

        const course = await this.prisma.course.findFirst({
            where: {
                id: courseId,
                status: CourseStatus.PUBLISHED,
                deletedAt: null
            },
            select: {
                id: true,
                courseType: true,
                price: true,
                discount: true
            }
        })
        if (!course) {
            throw new NotFoundException("Khóa học không tồn tại hoặc không còn khả dụng")
        }
        if (course.courseType === CourseType.FREE) {
            throw new BadRequestException(
                'Khóa học miễn phí có thể ghi danh trực tiếp',
            );
        }

        const enrollment = await this.prisma.enrollment.findUnique({
            where: {
                userId_courseId: {
                    userId,
                    courseId
                }
            },
            select: {
                id: true
            }
        })

        if (enrollment) {
            throw new ConflictException(
                'Bạn đã sở hữu khóa học này',
            );
        }

        const { finalPrice } = calculateCoursePricing(course.price, course.discount);
        return this.prisma.$transaction(async (tx) => {
            await tx.cart.createMany({
                data: [{ userId }],
                skipDuplicates: true
            })
            const cart = await tx.cart.findUniqueOrThrow({
                where: {
                    userId
                },
                select: {
                    id: true
                }
            })
            const createdItem = await tx.cartItem.createMany({
                data: [
                    {
                        cartId: cart.id,
                        courseId,
                        priceAtAddition: finalPrice
                    }
                ],
                skipDuplicates: true
            });

            return {
                courseId,
                added: createdItem.count > 0
            }
        })
    }

    async removeItem(userId: string, courseId: string) {
        //đọc devlog 2026-12-21 để bt vì sao dùng deletemany
        const result = await this.prisma.cartItem.deleteMany({
            where: {
                courseId,
                cart: {
                    userId
                }
            }
        })
        return {
            courseId,
            removed: result.count > 0
        }
    }

    async mergeCart(userId: string, dto: MergeCartDto) {
        const entries: CartEntry[] = dto.courseIds.map((e) => ({ courseId: e }))

        //kiểm tra điều kiện mua
        const { items } = await this.buildCartResponse(entries, userId);
        // Chỉ giữ các khóa đủ điều kiện thêm vào giỏ
        const eligibleItems = items.filter((item) => item.isAvailable);

        //Danh sach khoa hoc bi bo qua
        const skippedItems = items.filter((item) => !item.isAvailable).map((item) => ({
            courseId: item.courseId,
            reason: item.unavailableReason
        }));

        //Tạo cart và thêm các khóa hợp lệ vào
        let addedCount = 0;

        if (eligibleItems.length > 0) {
            addedCount = await this.prisma.$transaction(async (tx) => {
                //tạo giỏ hàng chưa tồn tại
                await tx.cart.createMany({
                    data: [{ userId }],
                    skipDuplicates: true
                })
                const cart = await tx.cart.findUniqueOrThrow({
                    where: {
                        userId
                    },
                    select: {
                        id: true
                    }
                })
                //thêm các khóa học hợp lệ vào
                const result = await tx.cartItem.createMany({
                    data: eligibleItems.map((item) => ({
                        cartId: cart.id,
                        courseId: item.courseId,
                        priceAtAddition: item.finalPrice
                    })),
                    skipDuplicates: true
                })
                return result.count;
            })
        }

        const duplicateCount = eligibleItems.length - addedCount;
        const cart = await this.getCartForStudent(userId)
        return {
            addedCount,
            duplicateCount,
            skippedItems,
            cart
        }


    }
}
