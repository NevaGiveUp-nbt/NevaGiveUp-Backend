import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CartService } from './cart.service';
import { Public } from '@/decorator/public.decorator';
import { ResponseMessage } from '@/decorator/responseMessage.decorator';
import { PreviewCartDto } from './dto/preview-cart.dto';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { CurrentUser } from '@/decorator/current-user.decorator';
import type { AuthUser } from '@/auth/interfaces/auth-user.interface';
import { MergeCartDto } from './dto/merge-cart.dto';

@Controller('cart')
export class CartController {
    constructor(private readonly cartService: CartService) { }

    @Public()
    @Post('preview')
    @HttpCode(HttpStatus.OK)
    @ResponseMessage("Lấy thông tin giỏ hàng thành công")
    preview(@Body() dto: PreviewCartDto) {
        return this.cartService.preview(dto);
    }

    @Get()
    @ResponseMessage('Lấy giỏ hàng thành công')
    getCart(@CurrentUser() user: AuthUser) {
        return this.cartService.getCartForStudent(user.id);
    }

    @Post('items')
    @HttpCode(HttpStatus.OK)
    @ResponseMessage("Đã cập nhật giỏ hàng")
    addToCart(@CurrentUser() user: AuthUser, @Body() dto: AddCartItemDto) {
        return this.cartService.addItemToCart(user.id, dto);
    }

    @Delete('items/:courseId')
    @ResponseMessage('Đã cập nhật giỏ hàng')
    removeItem(
        @CurrentUser() user: AuthUser,
        @Param('courseId', new ParseUUIDPipe({ version: '4' }))
        courseId: string,
    ) {
        return this.cartService.removeItem(user.id, courseId);
    }

    @Post("merge")
    @HttpCode(HttpStatus.OK)
    @ResponseMessage("Đã đồng bộ giỏ hàng")
    mergeCart(
        @CurrentUser() user: AuthUser,
        @Body() dto: MergeCartDto
    ) {
        return this.cartService.mergeCart(user.id, dto)
    }
}
