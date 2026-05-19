import Database from "better-sqlite3";
import { app } from "electron";
import { mkdirSync } from "node:fs";
import path from "node:path";

export type Sqlite = Database.Database;

export function openDatabase(): Sqlite {
  const dataDir = path.join(app.getPath("userData"), "data");
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "vidcraft.sqlite"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(db: Sqlite) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      rootPath TEXT NOT NULL,
      aspectRatio TEXT NOT NULL,
      frameRate INTEGER NOT NULL,
      targetPlatform TEXT NOT NULL,
      pinnedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS production_briefs (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      audience TEXT NOT NULL,
      durationSeconds INTEGER NOT NULL,
      platform TEXT NOT NULL,
      style TEXT NOT NULL,
      constraints TEXT NOT NULL,
      resultJson TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scripts (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      episodeId TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      confirmedVersionId TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      aiProviderId TEXT,
      aiModelId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS script_versions (
      id TEXT PRIMARY KEY,
      scriptId TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      versionNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      source TEXT NOT NULL,
      changeSummary TEXT,
      aiProviderId TEXT,
      aiModelId TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(scriptId, versionNumber)
    );

    CREATE INDEX IF NOT EXISTS idx_script_versions_project
      ON script_versions(projectId, scriptId, versionNumber);

    CREATE TABLE IF NOT EXISTS storyboard_scenes (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scriptId TEXT REFERENCES scripts(id) ON DELETE SET NULL,
      episodeId TEXT,
      characterIdsJson TEXT NOT NULL DEFAULT '[]',
      characterVersionIdsJson TEXT NOT NULL DEFAULT '[]',
      referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]',
      containsFace INTEGER NOT NULL DEFAULT 0,
      requiresIdentityConsistency INTEGER NOT NULL DEFAULT 0,
      confirmedVersionId TEXT,
      sceneNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      shotType TEXT NOT NULL,
      cameraMove TEXT NOT NULL,
      durationSeconds INTEGER NOT NULL,
      videoPrompt TEXT NOT NULL,
      audioPrompt TEXT NOT NULL,
      assetId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS storyboard_scene_versions (
      id TEXT PRIMARY KEY,
      sceneId TEXT NOT NULL REFERENCES storyboard_scenes(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scriptId TEXT REFERENCES scripts(id) ON DELETE SET NULL,
      episodeId TEXT,
      versionNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      shotType TEXT NOT NULL,
      cameraMove TEXT NOT NULL,
      durationSeconds INTEGER NOT NULL,
      videoPrompt TEXT NOT NULL,
      audioPrompt TEXT NOT NULL,
      characterIdsJson TEXT NOT NULL DEFAULT '[]',
      characterVersionIdsJson TEXT NOT NULL DEFAULT '[]',
      referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]',
      containsFace INTEGER NOT NULL DEFAULT 0,
      requiresIdentityConsistency INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      changeSummary TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(sceneId, versionNumber)
    );

    CREATE INDEX IF NOT EXISTS idx_storyboard_scene_versions_project
      ON storyboard_scene_versions(projectId, sceneId, versionNumber);

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      source TEXT NOT NULL,
      filePath TEXT NOT NULL,
      hash TEXT NOT NULL,
      metadataJson TEXT NOT NULL,
      license TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      baseUrl TEXT NOT NULL,
      apiKeyEncrypted TEXT,
      capabilitiesJson TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      lastHealthStatus TEXT NOT NULL DEFAULT 'unknown',
      lastHealthMessage TEXT,
      lastHealthAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_models (
      id TEXT PRIMARY KEY,
      providerId TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      modelId TEXT NOT NULL,
      capability TEXT NOT NULL,
      defaultParamsJson TEXT NOT NULL,
      maxDurationSeconds INTEGER,
      maxResolution TEXT,
      priceMetadataJson TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS video_generation_jobs (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      sceneId TEXT NOT NULL REFERENCES storyboard_scenes(id) ON DELETE CASCADE,
      providerId TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      modelId TEXT NOT NULL,
      prompt TEXT NOT NULL,
      referenceAssetId TEXT,
      referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]',
      characterVersionIdsJson TEXT NOT NULL DEFAULT '[]',
      durationSeconds INTEGER NOT NULL,
      aspectRatio TEXT NOT NULL,
      status TEXT NOT NULL,
      remoteJobId TEXT,
      outputAssetId TEXT,
      errorLog TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timelines (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      tracksJson TEXT NOT NULL,
      renderConfigJson TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_comments (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      authorMemberId TEXT,
      locatorJson TEXT,
      resolvedByMemberId TEXT,
      resolvedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_sync_configs (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      endpointUrl TEXT,
      authTokenEncrypted TEXT,
      enabled INTEGER NOT NULL,
      lastSyncStatus TEXT NOT NULL,
      lastSyncMessage TEXT,
      lastSyncAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collaboration_members (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      displayName TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(projectId, email)
    );

    CREATE TABLE IF NOT EXISTS collaboration_events (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      actorMemberId TEXT REFERENCES collaboration_members(id) ON DELETE SET NULL,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      locatorJson TEXT,
      statusTransitionJson TEXT,
      metadataJson TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS series_bibles (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      logline TEXT NOT NULL,
      genre TEXT NOT NULL,
      worldRules TEXT NOT NULL,
      visualStyle TEXT NOT NULL,
      narrativeTone TEXT NOT NULL,
      constraints TEXT NOT NULL,
      confirmedVersionId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS series_bible_versions (
      id TEXT PRIMARY KEY,
      bibleId TEXT NOT NULL REFERENCES series_bibles(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      versionNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      logline TEXT NOT NULL,
      genre TEXT NOT NULL,
      worldRules TEXT NOT NULL,
      visualStyle TEXT NOT NULL,
      narrativeTone TEXT NOT NULL,
      constraints TEXT NOT NULL,
      source TEXT NOT NULL,
      changeSummary TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(bibleId, versionNumber)
    );

    CREATE TABLE IF NOT EXISTS character_profiles (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      roleType TEXT NOT NULL,
      age TEXT NOT NULL,
      gender TEXT NOT NULL,
      identity TEXT NOT NULL,
      personality TEXT NOT NULL,
      speakingStyle TEXT NOT NULL,
      behaviorNotes TEXT NOT NULL,
      goals TEXT NOT NULL,
      appearance TEXT NOT NULL,
      wardrobe TEXT NOT NULL,
      relationships TEXT NOT NULL,
      positivePrompt TEXT NOT NULL,
      negativePrompt TEXT NOT NULL,
      referenceAssetId TEXT,
      lockedVersionId TEXT,
      status TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS character_versions (
      id TEXT PRIMARY KEY,
      characterId TEXT NOT NULL REFERENCES character_profiles(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      versionNumber INTEGER NOT NULL,
      name TEXT NOT NULL,
      roleType TEXT NOT NULL,
      age TEXT NOT NULL,
      gender TEXT NOT NULL,
      identity TEXT NOT NULL,
      personality TEXT NOT NULL,
      speakingStyle TEXT NOT NULL,
      behaviorNotes TEXT NOT NULL,
      goals TEXT NOT NULL,
      appearance TEXT NOT NULL,
      wardrobe TEXT NOT NULL,
      relationships TEXT NOT NULL,
      positivePrompt TEXT NOT NULL,
      negativePrompt TEXT NOT NULL,
      referenceAssetId TEXT,
      source TEXT NOT NULL,
      changeSummary TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(characterId, versionNumber)
    );

    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      episodeNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      goal TEXT NOT NULL,
      previousRecap TEXT NOT NULL,
      participatingCharacterIdsJson TEXT NOT NULL,
      newCharacterNotes TEXT NOT NULL,
      keyEvents TEXT NOT NULL,
      conflict TEXT NOT NULL,
      endingState TEXT NOT NULL,
      nextImpact TEXT NOT NULL,
      confirmedVersionId TEXT,
      status TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(projectId, episodeNumber)
    );

    CREATE TABLE IF NOT EXISTS episode_versions (
      id TEXT PRIMARY KEY,
      episodeId TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      versionNumber INTEGER NOT NULL,
      episodeNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      goal TEXT NOT NULL,
      previousRecap TEXT NOT NULL,
      participatingCharacterIdsJson TEXT NOT NULL,
      newCharacterNotes TEXT NOT NULL,
      keyEvents TEXT NOT NULL,
      conflict TEXT NOT NULL,
      endingState TEXT NOT NULL,
      nextImpact TEXT NOT NULL,
      source TEXT NOT NULL,
      changeSummary TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(episodeId, versionNumber)
    );

    CREATE TABLE IF NOT EXISTS continuity_ledgers (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      episodeId TEXT REFERENCES episodes(id) ON DELETE SET NULL,
      characterStates TEXT NOT NULL,
      relationshipStates TEXT NOT NULL,
      propStates TEXT NOT NULL,
      locationStates TEXT NOT NULL,
      openThreads TEXT NOT NULL,
      mustContinue TEXT NOT NULL,
      confirmedVersionId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS continuity_ledger_versions (
      id TEXT PRIMARY KEY,
      ledgerId TEXT NOT NULL REFERENCES continuity_ledgers(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      episodeId TEXT REFERENCES episodes(id) ON DELETE SET NULL,
      versionNumber INTEGER NOT NULL,
      characterStates TEXT NOT NULL,
      relationshipStates TEXT NOT NULL,
      propStates TEXT NOT NULL,
      locationStates TEXT NOT NULL,
      openThreads TEXT NOT NULL,
      mustContinue TEXT NOT NULL,
      source TEXT NOT NULL,
      changeSummary TEXT,
      createdAt TEXT NOT NULL,
      UNIQUE(ledgerId, versionNumber)
    );
  `);
}
