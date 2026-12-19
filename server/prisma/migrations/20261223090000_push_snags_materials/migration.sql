-- CreateEnum
CREATE TYPE "SnagStatus" AS ENUM ('OPEN', 'FIXED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SnagEventKind" AS ENUM ('RAISED', 'FIXED', 'REOPENED', 'CLOSED');

-- AlterTable
ALTER TABLE "EntryVersion" ADD COLUMN     "materials" JSONB;

-- CreateTable
CREATE TABLE "PushToken" (
    "token" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushToken_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "DailyReminder" (
    "projectId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyReminder_pkey" PRIMARY KEY ("projectId","date")
);

-- CreateTable
CREATE TABLE "Snag" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "stageId" UUID,
    "entryId" UUID,
    "status" "SnagStatus" NOT NULL DEFAULT 'OPEN',
    "raisedById" UUID NOT NULL,
    "byClient" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Snag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SnagEvent" (
    "id" UUID NOT NULL,
    "snagId" UUID NOT NULL,
    "kind" "SnagEventKind" NOT NULL,
    "byId" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "entryId" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SnagEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectMaterial" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "planned" DOUBLE PRECISION,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EntryMaterial" (
    "entryId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "EntryMaterial_pkey" PRIMARY KEY ("entryId","materialId")
);

-- CreateIndex
CREATE INDEX "PushToken_userId_idx" ON "PushToken"("userId");

-- CreateIndex
CREATE INDEX "Snag_projectId_status_idx" ON "Snag"("projectId", "status");

-- CreateIndex
CREATE INDEX "SnagEvent_snagId_idx" ON "SnagEvent"("snagId");

-- CreateIndex
CREATE INDEX "ProjectMaterial_projectId_idx" ON "ProjectMaterial"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectMaterial_projectId_name_key" ON "ProjectMaterial"("projectId", "name");

-- CreateIndex
CREATE INDEX "EntryMaterial_materialId_idx" ON "EntryMaterial"("materialId");

-- AddForeignKey
ALTER TABLE "PushToken" ADD CONSTRAINT "PushToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReminder" ADD CONSTRAINT "DailyReminder_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Snag" ADD CONSTRAINT "Snag_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Snag" ADD CONSTRAINT "Snag_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Snag" ADD CONSTRAINT "Snag_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Snag" ADD CONSTRAINT "Snag_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SnagEvent" ADD CONSTRAINT "SnagEvent_snagId_fkey" FOREIGN KEY ("snagId") REFERENCES "Snag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SnagEvent" ADD CONSTRAINT "SnagEvent_byId_fkey" FOREIGN KEY ("byId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SnagEvent" ADD CONSTRAINT "SnagEvent_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMaterial" ADD CONSTRAINT "ProjectMaterial_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntryMaterial" ADD CONSTRAINT "EntryMaterial_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntryMaterial" ADD CONSTRAINT "EntryMaterial_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "ProjectMaterial"("id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Every existing project starts with the common materials, like new ones (lib/materials.ts).
INSERT INTO "ProjectMaterial" ("id", "projectId", "name", "unit", "position")
SELECT gen_random_uuid(), p."id", m."name", m."unit", m."position"
FROM "Project" p
CROSS JOIN (VALUES
  ('Cement', 'bags', 1),
  ('Sand', 'tonnes', 2),
  ('Granite (aggregate)', 'tonnes', 3),
  ('Blocks', 'pieces', 4),
  ('Steel bars', 'lengths', 5)
) AS m("name", "unit", "position");
