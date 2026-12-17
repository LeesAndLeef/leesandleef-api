DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "orders" WHERE "pay_method" = 'bank' OR "status" = 'awaiting_transfer') THEN
    RAISE EXCEPTION 'Bank transfer orders still exist: settle or delete them before removing bank transfer';
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."order_status";--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending_payment', 'paid', 'shipped', 'cancelled');--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE "public"."order_status" USING "status"::"public"."order_status";--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "pay_method" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."pay_method";--> statement-breakpoint
CREATE TYPE "public"."pay_method" AS ENUM('card', 'wallet');--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "pay_method" SET DATA TYPE "public"."pay_method" USING "pay_method"::"public"."pay_method";