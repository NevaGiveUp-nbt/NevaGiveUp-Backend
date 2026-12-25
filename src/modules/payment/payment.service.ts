import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { UpdatePaymentDto } from './dto/update-payment.dto';
import { PrismaService } from '@/prisma/prisma.service';
import {
  EnrollmentStatus,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  generatePaymentCode,
  generateQrCodeUrl,
  parseSePayDate,
  verifySePaySignature,
} from '@/helpers/Payment.util';
import { ConfigService } from '@nestjs/config';
import { SePayWebhookDto } from './dto/sepay-webhook.dto';
import { Cron, CronExpression } from '@nestjs/schedule';
// class PaymentAlreadyProcessedError extends Error { }
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) { }

  async createPayment(userId: string, dto: CreatePaymentDto) {
    //bọc hàm bằng transaction
    const result = await this.prisma.$transaction(async (tx) => {
      //lock order
      const [order] = await tx.$queryRaw<Order[]>`
        SELECT * 
        FROM "Order" 
        WHERE "id" = ${dto.orderId}
        AND "userId" = ${userId}
        FOR NO KEY UPDATE
      `;
      if (!order) {
        throw new NotFoundException("Đơn hàng không tồn tại")
      }
      if (order.status !== OrderStatus.PENDING) {
        throw new ConflictException("Đơn hàng không còn khả dụng")
      }

      const now = new Date();

      //kiểm tra order hết hạn
      if (order.expiresAt && order.expiresAt <= now) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: OrderStatus.EXPIRED }
        })

        await tx.payment.updateMany({
          where: {
            orderId: order.id,
            status: {
              in: [
                PaymentStatus.PENDING,
                PaymentStatus.PROCESSING,
              ]
            }
          },
          data: {
            status: PaymentStatus.EXPIRED,
            failureReason: 'Order expired before payment was completed'
          }
        })
        return null;
      }

      if (order.currency === 'VND' && (!order.totalAmount.isInteger() || order.totalAmount.lessThanOrEqualTo(0))) {
        throw new ConflictException("Số tiền thanh toán phải là số nguyên lớn hơn 0")
      }

      //kiểm tra payment tồn tại
      const existingPayment = await tx.payment.findFirst({
        where: {
          orderId: order.id,
          status: {
            in: [
              PaymentStatus.PENDING,
              PaymentStatus.PROCESSING,
            ]
          }
        },
        orderBy: [{
          createdAt: 'desc',
        },
        {
          id: 'desc',
        }]
      });

      if (existingPayment) {
        if (!existingPayment.expiresAt || existingPayment.expiresAt > now) {
          return existingPayment;
        }

        await tx.payment.updateMany({
          where: {
            id: existingPayment.id,
            status: {
              in: [
                PaymentStatus.PENDING,
                PaymentStatus.PROCESSING
              ]
            }
          },
          data: {
            status: PaymentStatus.EXPIRED,
            failureReason: 'Payment expired'
          }
        })
      }

      //tạo mã thanh toán
      const paymentCode = await generatePaymentCode(tx);

      const config = {
        account: this.configService.getOrThrow<string>('SEPAY_BANK_ACCOUNT'),
        bank: this.configService.getOrThrow<string>('SEPAY_BANK_CODE'),
      };

      const qrCodeUrl = generateQrCodeUrl(paymentCode, order.totalAmount, config);

      //tạo payment mới
      return tx.payment.create({
        data: {
          orderId: order.id,
          provider: PaymentProvider.SEPAY,
          method: PaymentMethod.BANK_TRANSFER,
          status: PaymentStatus.PENDING,
          amount: order.totalAmount,
          currency: order.currency,
          paymentCode,
          qrCodeUrl,
          expiresAt: order.expiresAt,
        }
      })
    });

    if (!result) {
      throw new ConflictException("Đơn hàng đã hết hạn")
    }
    return result;
  }

  async handleSePayWebhook(
    data: SePayWebhookDto,
    rawBody?: Buffer,
    signature?: string,
    timestamp?: string,
  ) {
    const secret = this.configService.getOrThrow<string>(
      'SEPAY_WEBHOOK_SECRET',
    );

    verifySePaySignature(rawBody, signature, timestamp, secret);

    if (data.transferType !== 'in') {
      return;
    }
    if (!data.code) {
      this.logger.warn(
        `[SePay] Missing payment code: transactionId=${data.id}`,
      );
      return;
    }

    // Tìm payment theo Payment code
    const payment = await this.prisma.payment.findUnique({
      where: {
        paymentCode: data.code,
      },
      include: {
        order: {
          include: {
            orderItems: true,
          },
        },
      },
    });

    if (!payment) {
      this.logger.warn(`[SePay] Payment not found: transactionId=${data.id}`);
      return;
    }

    //hien tai chi ho tro sepay provider
    if (payment.provider !== PaymentProvider.SEPAY) {
      this.logger.warn(
        `[SePay] Unexpected payment provider: transactionId=${data.id}, paymentId=${payment.id}`,
      );
      return;
    }

    // Dùng transactionDate (thời điểm user thực sự chuyển tiền) để quyết định
    // Nếu user chuyển tiền TRƯỚC lúc hết hạn → chấp nhận, dù webhook đến muộn
    const txDate = parseSePayDate(data.transactionDate);
    if (Number.isNaN(txDate.getTime())) {
      throw new BadRequestException('Invalid SePay transaction date');
    }


    //kiem tra transaction payment exist

    // const transactionExist = await this.prisma.paymentTransaction.findUnique({
    //   where: {
    //     provider_providerTransactionId: {
    //       provider: PaymentProvider.SEPAY,
    //       providerTransactionId: String(data.id),
    //     },
    //   },
    // });

    // if (transactionExist) {
    //   return;
    // }

    //check số tiền giao dịch có khớp trong payment của hệ thống khong
    const transferAmount = new Prisma.Decimal(data.transferAmount);


    await this.prisma.$transaction(async (tx) => {
      const createTransaction = await tx.paymentTransaction.createMany({
        data: [{
          paymentId: payment.id,
          provider: PaymentProvider.SEPAY,
          providerTransactionId: String(data.id),
          referenceCode: data.referenceCode ?? null,
          amount: transferAmount,
          transferType: data.transferType,
          transactionDate: txDate,
          content: data.content,
          rawPayload: data as unknown as Prisma.InputJsonValue,
          processedAt: null,
        },
        ],
        skipDuplicates: true,
      });
      if (createTransaction.count === 0) {
        return;
      }

      const validPaymentStatuses: PaymentStatus[] = [
        PaymentStatus.PROCESSING,
        PaymentStatus.PENDING,
        PaymentStatus.EXPIRED,
      ];
      // Kiem tra order status — cho phép EXPIRED nếu user đã thanh toán trước hạn
      const validOrderStatuses: OrderStatus[] = [
        OrderStatus.PENDING,
        OrderStatus.EXPIRED,
      ];
      //da mua roi
      if (payment.status === PaymentStatus.PAID) {
        return;
      }

      // Payment đã bị đánh dấu FAILED (ví dụ: số tiền không khớp lần trước)
      if (payment.status === PaymentStatus.FAILED) {
        return;
      }

      if (!validPaymentStatuses.includes(payment.status) ||
        !validOrderStatuses.includes(payment.order.status)) {
        this.logger.warn(
          `[SePay] Transaction requires reconciliation: ` +
          `transactionId=${data.id}, ` +
          `paymentId=${payment.id}, ` +
          `paymentStatus=${payment.status}, ` +
          `orderStatus=${payment.order.status}`,
        )
        return;
      }

      // Check payment expired — so sánh với thời điểm giao dịch thực tế
      if (payment.expiresAt && txDate > payment.expiresAt) {
        this.logger.warn(
          `[SePay] Transfer after payment expiry: transactionId=${data.id}, paymentId=${payment.id}`,
        );
        return;
      }

      if (payment.order.expiresAt && txDate > payment.order.expiresAt) {
        this.logger.warn(
          `[SePay] Transfer after order expiry: transactionId=${data.id}, orderId=${payment.orderId}`,
        );
        return;
      }

      //sai số tiền
      if (!transferAmount.equals(payment.amount)) {
        this.logger.warn(
          `[SePay] Amount mismatch: ` +
          `transactionId=${data.id}, ` +
          `paymentId=${payment.id}, ` +
          `received=${transferAmount.toString()}, ` +
          `expected=${payment.amount.toString()}`,
        );

        return;
      }

      //thay đổi trạng thái order (bao gồm cả EXPIRED → PAID trong grace period)
      const updatedOrder = await tx.order.updateMany({
        where: {
          id: payment.orderId,
          status: {
            in: [OrderStatus.PENDING, OrderStatus.EXPIRED],
          },
        },
        data: {
          status: OrderStatus.PAID,
          paidAt: txDate,
        },
      });

      // Đơn hàng đã được xử lý bởi một payment khác
      if (updatedOrder.count === 0) {
        this.logger.warn(
          `[SePay] Order no longer payable: ` +
          `orderId=${payment.orderId}, ` +
          `transactionId=${data.id}`,
        );
        return;
      }

      // Prisma updateMany không hỗ trợ relation filter,
      // nhưng order đã được validate ở trên nên chỉ cần filter payment status
      // Bao gồm cả EXPIRED để xử lý trường hợp cron đã expire nhưng user đã thanh toán
      const updatedPayment = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: {
            in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING, PaymentStatus.EXPIRED],
          },
        },
        data: {
          status: PaymentStatus.PAID,
          paidAt: txDate,
          failureReason: null
        },
      });
      if (updatedPayment.count === 0) {
        throw new Error(
          `Cannot update payment ${payment.id}`,
        );
      }

      //cập nhật trạng thái order item và tạo enrollment
      for (const item of payment.order.orderItems) {
        const createEnrollment = await tx.enrollment.createMany({
          data: [{
            userId: payment.order.userId,
            courseId: item.courseId,
            orderId: payment.orderId,
            status: EnrollmentStatus.ENROLLED
          }],
          skipDuplicates: true
        })
        if (createEnrollment.count === 0) {
          continue;
        }

        await tx.course.update({
          where: {
            id: item.courseId,
          },
          data: {
            studentCount: {
              increment: 1,
            },
          },
        });

      }
      //xoá các khóa học đã thanh toán khỏi giỏ hàng
      const purchasedCourseIds = payment.order.orderItems.map((item) => item.courseId)
      await tx.cartItem.deleteMany({
        where: {
          cart: {
            userId: payment.order.userId
          },
          courseId: {
            in: purchasedCourseIds
          }
        }
      })

      //Đánh dấu giao dịch xử lý thành công
      await tx.paymentTransaction.update({
        where: {
          provider_providerTransactionId: {
            provider: PaymentProvider.SEPAY,
            providerTransactionId: String(data.id)
          }
        },
        data: {
          processedAt: new Date()
        }
      })
    });
  }

  findAll() {
    return '123';
  }

  async findOne(userId: string, orderNumber: string) {

    const paymentSelect = {
      id: true,
      orderId: true,
      provider: true,
      method: true,
      status: true,
      amount: true,
      currency: true,
      paymentCode: true,
      expiresAt: true,
      paidAt: true,
      failureReason: true,
      qrCodeUrl: true,
      createdAt: true,
      updatedAt: true,
      order: {
        select: {
          id: true,
          orderNumber: true,
          status: true,

          subtotal: true,
          discountAmount: true,
          totalAmount: true,

          orderItems: {
            orderBy: {
              id: "asc"
            },
            select: {
              courseId: true,
              originalPrice: true,
              discountAmount: true,
              finalPrice: true,

              course: {
                select: {
                  title: true,
                  slug: true,
                  thumbnail: true
                }
              }
            }
          }
        },
      },
    } satisfies Prisma.PaymentSelect;

    const paymentWhere: Prisma.PaymentWhereInput = {
      order: {
        orderNumber,
        userId
      }
    };

    const paymentOrderBy: Prisma.PaymentOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' }
    ];
    const preferredPayment = await this.prisma.payment.findFirst({
      where: {
        ...paymentWhere,
        OR: [
          {
            status: PaymentStatus.PAID,
            order: {
              status: OrderStatus.PAID
            }
          },
          {
            status: {
              in: [
                PaymentStatus.PENDING,
                PaymentStatus.PROCESSING
              ]
            },
            order: {
              status: OrderStatus.PENDING
            }
          },
          {
            status: PaymentStatus.REFUNDED,
            order: {
              status: OrderStatus.REFUNDED
            }
          }
        ]
      },
      orderBy: paymentOrderBy,
      select: paymentSelect
    });

    const payment = preferredPayment ?? (await this.prisma.payment.findFirst({
      where: paymentWhere,
      orderBy: paymentOrderBy,
      select: paymentSelect
    }));

    if (!payment) {
      throw new NotFoundException('Không tìm thấy giao dịch');
    }

    const bankInfo = {
      account: this.configService.getOrThrow<string>('SEPAY_BANK_ACCOUNT'),
      bank: this.configService.getOrThrow<string>('SEPAY_BANK_CODE'),
    };

    return {
      ...payment,
      bank: {
        accountNumber: bankInfo.account,
        bankName: bankInfo.bank,
      },
    };
  }

  update(id: number, updatePaymentDto: UpdatePaymentDto) {
    return `This action updates a #${id} payment`;
  }

  remove(id: number) {
    return `This action removes a #${id} payment`;
  }

  /**
   * Cron job chạy mỗi 5 phút để cleanup:
   * - Order PENDING đã hết hạn → EXPIRED
   * - Payment PENDING/PROCESSING đã hết hạn → EXPIRED
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleExpiredOrdersAndPayments() {
    const now = new Date();

    // 1. Check order expired
    const expiredOrders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        expiresAt: {
          lte: now,
        },
      },
      select: {
        id: true,
      },
    });

    for (const order of expiredOrders) {
      await this.prisma.$transaction(async (tx) => {
        const updatedOrder = await tx.order.updateMany({
          where: {
            id: order.id,
            status: OrderStatus.PENDING,
            expiresAt: {
              lte: now,
            },
          },
          data: {
            status: OrderStatus.EXPIRED,
          },
        });

        if (updatedOrder.count === 0) {
          return;
        }

        await tx.payment.updateMany({
          where: {
            orderId: order.id,
            status: {
              in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING],
            },
          },
          data: {
            status: PaymentStatus.EXPIRED,
            failureReason: 'Order expired',
          },
        });
      });
      this.logger.log(`Đã dọn dẹp các order và payment hết hạn`);
    }
  }
}
