-- Task #38 (F08, RN-12): a draft or credit-blocked order can be cancelled.
-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'CANCELLED';
