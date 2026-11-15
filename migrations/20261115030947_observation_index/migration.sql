CREATE TABLE "spherex_observations" (
	"scan" uuid,
	"key" text,
	"partition" text NOT NULL,
	"etag" text NOT NULL,
	"bytes" integer NOT NULL,
	"detector" integer NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"em_min" double precision NOT NULL,
	"em_max" double precision NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"z" double precision NOT NULL,
	"radius" double precision NOT NULL,
	"chord" double precision NOT NULL,
	"sky_bounds" box GENERATED ALWAYS AS (box(point(x-chord,y-chord),point(x+chord,y+chord))) STORED,
	"metadata" jsonb NOT NULL,
	CONSTRAINT "spherex_observations_pkey" PRIMARY KEY("scan","key"),
	CONSTRAINT "spherex_observations_bounds" CHECK ("radius" between 0 and 5 and "x" between -1 and 1 and "y" between -1 and 1 and "z" between -1 and 1 and "em_min">0 and "em_max">="em_min" and "detector" between 1 and 6)
);
--> statement-breakpoint
CREATE TABLE "spherex_partitions" (
	"prefix" text PRIMARY KEY,
	"release" text NOT NULL,
	"published_scan" uuid,
	"scanning" uuid,
	"cursor" text,
	"updated_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "spherex_releases" (
	"release" text PRIMARY KEY,
	"listed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "spherex_observations_sky_idx" ON "spherex_observations" USING gist ("sky_bounds");--> statement-breakpoint
CREATE INDEX "spherex_observations_time_idx" ON "spherex_observations" ("observed_at","detector");--> statement-breakpoint
CREATE INDEX "spherex_observations_partition_idx" ON "spherex_observations" ("partition","scan");--> statement-breakpoint
ALTER TABLE "spherex_observations" ADD CONSTRAINT "spherex_observations_partition_spherex_partitions_prefix_fkey" FOREIGN KEY ("partition") REFERENCES "spherex_partitions"("prefix");--> statement-breakpoint
ALTER TABLE "spherex_partitions" ADD CONSTRAINT "spherex_partitions_release_spherex_releases_release_fkey" FOREIGN KEY ("release") REFERENCES "spherex_releases"("release");
--> statement-breakpoint
CREATE FUNCTION spherex_index_status() RETURNS TABLE(complete boolean,published integer,partitions integer,updated_at text)
LANGUAGE sql STABLE AS $$
 SELECT (SELECT count(*)=2 FROM spherex_releases WHERE listed_at>now()-interval '7 days')
        AND count(*)>0 AND coalesce(bool_and(published_scan IS NOT NULL AND scanning IS NULL AND updated_at>now()-interval '7 days'),false),
        count(*) FILTER(WHERE published_scan IS NOT NULL)::integer,count(*)::integer,
        to_char(min(updated_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
 FROM spherex_partitions
$$;
--> statement-breakpoint
CREATE FUNCTION spherex_search(p_ra double precision,p_dec double precision,radius_deg double precision,
 start_at timestamptz,end_at timestamptz,low_um double precision,high_um double precision,releases text[])
RETURNS SETOF spherex_observations LANGUAGE sql STABLE AS $$
 WITH q AS (SELECT cos(radians(p_dec))*cos(radians(p_ra)) AS x,
 cos(radians(p_dec))*sin(radians(p_ra)) AS y,sin(radians(p_dec)) AS z,
 2*sin(radians(radius_deg)/2) AS chord)
 SELECT o.* FROM spherex_observations o JOIN spherex_partitions p ON p.prefix=o.partition AND p.published_scan=o.scan CROSS JOIN q
 WHERE p.release=ANY(releases) AND radius_deg BETWEEN 0 AND 2
 AND o.sky_bounds && box(point(q.x-q.chord,q.y-q.chord),point(q.x+q.chord,q.y+q.chord))
 AND o.z-o.chord<=q.z+q.chord AND o.z+o.chord>=q.z-q.chord
 AND o.x*q.x+o.y*q.y+o.z*q.z>=cos(radians(o.radius+radius_deg))-1e-12
 AND (start_at IS NULL OR o.observed_at>=start_at) AND (end_at IS NULL OR o.observed_at<end_at)
 AND o.em_min<=high_um AND o.em_max>=low_um
$$;
