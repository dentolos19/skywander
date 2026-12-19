-- Sky bounds for observation search. The R*Tree stores each observation's unit-vector bounding box under the
-- observation's rowid; the triggers keep it in step with spherex_observations.
CREATE VIRTUAL TABLE `spherex_observation_bounds` USING rtree(`id`, `min_x`, `max_x`, `min_y`, `max_y`, `min_z`, `max_z`);
--> statement-breakpoint
CREATE TRIGGER `spherex_observation_bounds_insert` AFTER INSERT ON `spherex_observations` BEGIN
  INSERT INTO `spherex_observation_bounds` VALUES (new.rowid, new.x-new.chord, new.x+new.chord, new.y-new.chord, new.y+new.chord, new.z-new.chord, new.z+new.chord);
END;
--> statement-breakpoint
CREATE TRIGGER `spherex_observation_bounds_update` AFTER UPDATE OF `x`, `y`, `z`, `chord` ON `spherex_observations` BEGIN
  UPDATE `spherex_observation_bounds` SET `min_x`=new.x-new.chord, `max_x`=new.x+new.chord, `min_y`=new.y-new.chord, `max_y`=new.y+new.chord, `min_z`=new.z-new.chord, `max_z`=new.z+new.chord WHERE `id`=new.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `spherex_observation_bounds_delete` AFTER DELETE ON `spherex_observations` BEGIN
  DELETE FROM `spherex_observation_bounds` WHERE `id`=old.rowid;
END;
