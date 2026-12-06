CREATE TABLE "report_watch" (
	"report_id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"snapshot" jsonb,
	"snapshot_version" integer,
	"checked_at" timestamp with time zone,
	"investigated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "watch_findings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "watch_findings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"report_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"package" text NOT NULL,
	"version" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"facts" jsonb NOT NULL,
	"already_there" boolean NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watch_findings_finding_unique" UNIQUE("report_id","package","version","kind","key"),
	CONSTRAINT "watch_findings_kind_check" CHECK ("watch_findings"."kind" in ('vulnerability', 'deprecation', 'no_release')),
	CONSTRAINT "watch_findings_status_check" CHECK ("watch_findings"."status" in ('open', 'dismissed', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "watch_proposals" (
	"report_id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"base_version" integer NOT NULL,
	"report" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_versions" DROP CONSTRAINT "report_versions_source_check";--> statement-breakpoint
ALTER TABLE "report_watch" ADD CONSTRAINT "report_watch_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_watch" ADD CONSTRAINT "report_watch_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_findings" ADD CONSTRAINT "watch_findings_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_findings" ADD CONSTRAINT "watch_findings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_proposals" ADD CONSTRAINT "watch_proposals_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_proposals" ADD CONSTRAINT "watch_proposals_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_source_check" CHECK ("report_versions"."source" in ('pipeline', 'refresh', 'chat', 'agent', 'watch'));