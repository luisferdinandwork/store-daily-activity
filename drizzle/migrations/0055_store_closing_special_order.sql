ALTER TABLE "store_closing_tasks" ADD COLUMN "special_order_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "store_closing_tasks" ADD COLUMN "special_order_photos" text;--> statement-breakpoint
ALTER TABLE "store_closing_tasks" ADD COLUMN "special_order_by" text;--> statement-breakpoint
ALTER TABLE "store_closing_tasks" ADD COLUMN "special_order_at" timestamp;--> statement-breakpoint
ALTER TABLE "store_closing_tasks" ADD CONSTRAINT "store_closing_tasks_special_order_by_users_id_fk" FOREIGN KEY ("special_order_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;