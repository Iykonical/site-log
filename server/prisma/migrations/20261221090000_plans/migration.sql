-- CreateEnum
CREATE TYPE "Plan" AS ENUM ('FREE', 'SOLO', 'FIRM', 'ENTERPRISE');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "createdById" UUID;

-- CreateTable
CREATE TABLE "Subscription" (
    "id" UUID NOT NULL,
    "orgId" UUID,
    "userId" UUID,
    "plan" "Plan" NOT NULL,
    "paidUntil" TIMESTAMP(3),
    "siteLimit" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanRequest" (
    "id" UUID NOT NULL,
    "orgId" UUID,
    "requestedBy" UUID NOT NULL,
    "plan" "Plan" NOT NULL,
    "message" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_orgId_key" ON "Subscription"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_userId_key" ON "Subscription"("userId");

-- CreateIndex
CREATE INDEX "PlanRequest_orgId_idx" ON "PlanRequest"("orgId");

-- CreateIndex
CREATE INDEX "Project_createdById_idx" ON "Project"("createdById");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRequest" ADD CONSTRAINT "PlanRequest_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRequest" ADD CONSTRAINT "PlanRequest_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A plan belongs to a firm or to one person, never both or neither.
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_one_owner"
  CHECK (("orgId" IS NULL) <> ("userId" IS NULL));

-- Existing projects: the earliest manager counts as the creator.
UPDATE "Project" p SET "createdById" = (
  SELECT m."userId" FROM "ProjectMember" m
  WHERE m."projectId" = p.id AND m.role = 'MANAGER'
  ORDER BY m."createdAt" ASC LIMIT 1
);

-- Everyone already using Site Log (the pilot) keeps every feature on the Firm plan until
-- the end of February 2027; scripts/set-plan.ts changes it.
INSERT INTO "Subscription" ("id", "orgId", "plan", "paidUntil", "note", "updatedAt")
SELECT gen_random_uuid(), o.id, 'FIRM', '2027-03-01T00:00:00Z', 'Pilot: set at launch of plans', CURRENT_TIMESTAMP
FROM "Organization" o;

INSERT INTO "Subscription" ("id", "userId", "plan", "paidUntil", "note", "updatedAt")
SELECT gen_random_uuid(), u.id, 'FIRM', '2027-03-01T00:00:00Z', 'Pilot: set at launch of plans', CURRENT_TIMESTAMP
FROM "User" u
WHERE EXISTS (SELECT 1 FROM "Project" p WHERE p."orgId" IS NULL AND p."createdById" = u.id);
