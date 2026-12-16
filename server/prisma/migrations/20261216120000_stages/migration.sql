-- CreateEnum
CREATE TYPE "StageEventKind" AS ENUM ('COMPLETED', 'REOPENED');

-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "stageId" UUID;

-- AlterTable
ALTER TABLE "EntryVersion" ADD COLUMN     "stageId" UUID;

-- CreateTable
CREATE TABLE "Stage" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "plannedDays" INTEGER,
    "completedAt" TIMESTAMP(3),
    "completedById" UUID,
    "completionNote" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StageClosingPhoto" (
    "stageId" UUID NOT NULL,
    "photoId" UUID NOT NULL,

    CONSTRAINT "StageClosingPhoto_pkey" PRIMARY KEY ("stageId","photoId")
);

-- CreateTable
CREATE TABLE "StageEvent" (
    "id" UUID NOT NULL,
    "stageId" UUID NOT NULL,
    "kind" "StageEventKind" NOT NULL,
    "byId" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Stage_projectId_idx" ON "Stage"("projectId");

-- CreateIndex
CREATE INDEX "StageEvent_stageId_idx" ON "StageEvent"("stageId");

-- CreateIndex
CREATE INDEX "Entry_stageId_idx" ON "Entry"("stageId");

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageClosingPhoto" ADD CONSTRAINT "StageClosingPhoto_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageClosingPhoto" ADD CONSTRAINT "StageClosingPhoto_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageEvent" ADD CONSTRAINT "StageEvent_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageEvent" ADD CONSTRAINT "StageEvent_byId_fkey" FOREIGN KEY ("byId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Give every existing project the default stage list (same as DEFAULT_STAGES in
-- src/lib/stages.ts). Existing entries stay without a stage.
INSERT INTO "Stage" ("id", "projectId", "name", "position")
SELECT gen_random_uuid(), p."id", s.name, s.position
FROM "Project" p
CROSS JOIN (VALUES
  ('Site preparation and setting out', 1),
  ('Foundation', 2),
  ('Substructure and DPC', 3),
  ('Blockwork', 4),
  ('Lintel and upper floor slab', 5),
  ('Roofing', 6),
  ('Plastering', 7),
  ('Electrical and plumbing', 8),
  ('Windows and doors', 9),
  ('Finishes', 10),
  ('External works', 11)
) AS s(name, position);
