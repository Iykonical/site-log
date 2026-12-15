-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "mockedLocation" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Photo" ADD COLUMN     "sha256" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "siteLatitude" DOUBLE PRECISION,
ADD COLUMN     "siteLongitude" DOUBLE PRECISION,
ADD COLUMN     "siteRadiusM" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Photo_sha256_key" ON "Photo"("sha256");
