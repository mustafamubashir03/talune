-- AlterTable
ALTER TABLE "source"
ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "mimeType" TEXT,
ADD COLUMN     "fileSize" INTEGER;
