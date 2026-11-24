CREATE TABLE "store_closing_corrections" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_id" integer NOT NULL,
	"store_id" integer NOT NULL,
	"date" timestamp NOT NULL,
	"reason" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"corrected_by" text NOT NULL,
	"corrected_role" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_returns" ADD COLUMN "transaction_date" date;--> statement-breakpoint
ALTER TABLE "store_closing_corrections" ADD CONSTRAINT "store_closing_corrections_task_id_store_closing_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."store_closing_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_closing_corrections" ADD CONSTRAINT "store_closing_corrections_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_closing_corrections" ADD CONSTRAINT "store_closing_corrections_corrected_by_users_id_fk" FOREIGN KEY ("corrected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_closing_corrections_store_idx" ON "store_closing_corrections" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE INDEX "store_closing_corrections_task_idx" ON "store_closing_corrections" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "sales_returns_transaction_idx" ON "sales_returns" USING btree ("transaction_date");