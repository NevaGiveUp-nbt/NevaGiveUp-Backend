-- AlterTable
ALTER TABLE "LessonProgress" ALTER COLUMN "completedAt" DROP NOT NULL,
ALTER COLUMN "completedAt" DROP DEFAULT;
