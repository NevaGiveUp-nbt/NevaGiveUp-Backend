import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { CourseStatus, CourseType, OrderStatus } from '@prisma/client';
import { generateOrderNumber } from '@/helpers/Payment.util';
import { calculateCartSummary, calculateCoursePricing } from '@/helpers/CoursePricing.util';
import { CheckoutCartDto } from './dto/checkout-cart.dto';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) { }

  private async placeOrder(userId: string, courseIds: string[], expectedPrices?: Map<string, string>) {
    return this.prisma.$transaction(async (tx) => {
      const users = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE;
      `;

      //dùng cơ chế Row-level lock giống bên payment service
      if (users.length === 0) {
        throw new NotFoundException("Không tìm thấy tài khoản")
      }

      //kiểm tra khóa thuộc giỏ hàng
      if (expectedPrices) {
        const cartItemCount = await tx.cartItem.count({
          where: {
            cart: {
              userId
            },
            courseId: {
              in: courseIds
            }
          }
        })

        if (cartItemCount !== courseIds.length) {
          throw new ConflictException({ code: 'CART_CHANGED', message: "Giỏ hàng đã thay đổi, vui lòng kiểm tra lại" })
        }
      }

      //kiểm tra thông tin course
      const courses = await tx.course.findMany({
        where: {
          id: {
            in: courseIds
          },
          deletedAt: null,
          status: CourseStatus.PUBLISHED
        },
        select: {
          id: true,
          price: true,
          discount: true,
          courseType: true
        },
        orderBy: {
          id: 'asc'
        }
      })
      if (courses.length !== courseIds.length) {
        throw new ConflictException({
          code: 'COURSE_UNAVAILABLE',
          message: 'Một số khóa học không còn khả dụng',
        });
      }

      //kiểm tra enrollment
      const enrollment = await tx.enrollment.findFirst({
        where: {
          userId,
          courseId: {
            in: courseIds
          }
        },
        select: {
          courseId: true
        }
      })
      if (enrollment) {
        throw new ConflictException({
          code: 'COURSE_ALREADY_OWNED',
          courseId: enrollment.courseId,
          message: 'Bạn đã sở hữu một khóa học trong danh sách',
        });
      }

      //tính giá và kiểm tra thay đổi
      const lines = courses.map((c) => {
        if (c.courseType !== CourseType.PAID) {
          throw new BadRequestException("Khóa học miễn phí có thể ghi danh trực tiếp")
        }

        if (!c.price.isInteger() || !c.discount.isInteger()) {
          throw new ConflictException(
            'Giá khóa học không hợp lệ cho thanh toán VND',
          );
        }

        const pricing = calculateCoursePricing(c.price, c.discount);
        if (expectedPrices) {
          const expectedPrice = expectedPrices.get(c.id)
          if (expectedPrice === undefined || !pricing.finalPrice.equals(expectedPrice)) {
            throw new ConflictException({
              code: 'PRICE_CHANGED',
              courseId: c.id,
              currentPrice: pricing.finalPrice.toString(),
              message: 'Giá khóa học đã thay đổi, vui lòng xác nhận lại',
            });
          }
        }

        return {
          courseId: c.id,
          ...pricing
        }
      })

      //Chống tạo order trùng

      //khai bao du lieu can tra ve
      const include = {
        orderItems: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                thumbnail: true
              }
            }
          }
        }
      }

      //tim don dang cho
      const pendingOrders = await tx.order.findMany({
        where: {
          userId,
          status: OrderStatus.PENDING,
          expiresAt: {
            gt: new Date()
          },
          orderItems: {
            some: { //Tìm những đơn hàng có ít nhất một khóa học trùng với danh sách đang checkout
              courseId: {
                in: courseIds
              }
            }
          }
        },
        include
      })

      //kiểm tra đơn có hoàn toàn giống nhau k
      if (pendingOrders.length > 0) {
        const existingOrder = pendingOrders[0];

        const isSameOrder = pendingOrders.length === 1 && existingOrder.orderItems.length === lines.length &&
          lines.every((l) => existingOrder.orderItems.some((o) =>
            o.courseId === l.courseId &&
            o.finalPrice.equals(l.finalPrice) &&
            o.originalPrice.equals(l.originalPrice)
          ))

        if (isSameOrder) {
          return existingOrder;
        }

        throw new ConflictException({
          code: "ORDER_OVERLAP",
          orderNumber: existingOrder.orderNumber,
          message: "Bạn đang có một đơn hàng chưa thanh toán với các khóa học tương tự, vui lòng hoàn thành đơn hàng trước",
        })
      }

      //tạo order và orderItem

      //tinh tien
      const { subtotal, discountAmount, totalAmount, currency } = calculateCartSummary(lines);
      //kiểm tra thêm có vượt giới hạn db k
      if (
        subtotal.greaterThan('9999999999.99') ||
        totalAmount.greaterThan('9999999999.99')
      ) {
        throw new BadRequestException(
          'Tổng giá trị đơn hàng vượt giới hạn cho phép',
        );
      }

      //tao order
      return tx.order.create({
        data: {
          orderNumber: generateOrderNumber(),
          userId,
          subtotal,
          discountAmount,
          totalAmount,
          currency,
          status: "PENDING",
          expiresAt: new Date(Date.now() + 15 * 60 * 1000), //15p
          orderItems: {
            create: lines.map((l) => ({
              courseId: l.courseId,
              originalPrice: l.originalPrice,
              finalPrice: l.finalPrice,
              discountAmount: l.discountAmount
            }))
          }
        },
        include
      })
    })
  }

  async create(userId: string, createOrderDto: CreateOrderDto) {
    return this.placeOrder(userId, [createOrderDto.courseId])
  }

  checkout(userId: string, dto: CheckoutCartDto) {
    const expectedPrices = new Map(dto.items.map((item) => [
      item.courseId,
      item.expectedPrice
    ]))

    const courseIds = [...expectedPrices.keys()]
    return this.placeOrder(userId, courseIds, expectedPrices)
  }

  findAll() {
    return `This action returns all orders`;
  }

  findOne(id: number) {
    return `This action returns a #${id} order`;
  }

  update(id: number, updateOrderDto: UpdateOrderDto) {
    return `This action updates a #${id} order`;
  }

  remove(id: number) {
    return `This action removes a #${id} order`;
  }
}
