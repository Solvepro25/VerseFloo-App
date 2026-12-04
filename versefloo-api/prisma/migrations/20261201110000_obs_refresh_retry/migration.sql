-- Allows a refresh to be retried safely when its reply was lost. Additive only.
ALTER TABLE "ObsRefreshToken" ADD COLUMN "rotationKeyHash" TEXT;
