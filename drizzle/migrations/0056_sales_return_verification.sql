CREATE TABLE "sales_return_reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"sales_return_id" integer NOT NULL,
	"action" text NOT NULL,
	"comment" text,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"before" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "finance_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "finance_comment" text;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "finance_reviewed_by" text;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "finance_reviewed_at" timestamp;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "fix_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "resubmitted_at" timestamp;--> statement-breakpoint
ALTER TABLE "sales_return_reviews" ADD CONSTRAINT "sales_return_reviews_sales_return_id_sales_returns_id_fk" FOREIGN KEY ("sales_return_id") REFERENCES "public"."sales_returns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_reviews" ADD CONSTRAINT "sales_return_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_return_reviews_return_idx" ON "sales_return_reviews" USING btree ("sales_return_id","created_at");--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_finance_reviewed_by_users_id_fk" FOREIGN KEY ("finance_reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_returns_finance_status_idx" ON "sales_returns" USING btree ("finance_status","store_id");