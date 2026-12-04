ALTER TABLE "issues" ADD COLUMN "store_visit_id" text;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_store_visit_id_store_visits_id_fk" FOREIGN KEY ("store_visit_id") REFERENCES "public"."store_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issues_store_visit_idx" ON "issues" USING btree ("store_visit_id");