-- Account deletion: the person's row is kept without their details (see lib/account-deletion.ts).
ALTER TYPE "ChallengePurpose" ADD VALUE 'DELETE_ACCOUNT';

ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
