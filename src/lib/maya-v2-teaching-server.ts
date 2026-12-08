// Server sources for Maya's v2 teaching brief (UNI-394): the hosted method records and the repo's level files.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { supabaseMethodSources, type ExamplesFile, type MethodSources, type TopicMapFile } from "@/lib/maya-v2-teaching";
import topicMap3 from "../../docs/workbook-v2-levels/level-3/topic-map.json";
import examples3 from "../../docs/workbook-v2-levels/level-3/worked-examples.json";

/** Every level with a topic map. A topic of another level gets the no-method brief until its map lands. */
const LEVELS: readonly { map: TopicMapFile; examples: ExamplesFile }[] = [{ map: topicMap3 as TopicMapFile, examples: examples3 as ExamplesFile }];

export const serverMethodSources = (db: SupabaseClient<Database>): MethodSources => supabaseMethodSources(db, LEVELS);
