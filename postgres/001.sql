CREATE TABLE profiles (
    id uuid PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dataset_catalog (
    owner uuid NOT NULL REFERENCES profiles(id),
    dataset text NOT NULL,
    alias text NOT NULL,
    cover integer NOT NULL CHECK (cover > 0),
    PRIMARY KEY (owner, dataset)
);
CREATE TABLE selections (
    id uuid PRIMARY KEY,
    owner uuid NOT NULL REFERENCES profiles(id),
    dataset text NOT NULL,
    fingerprint text NOT NULL,
    start_index integer NOT NULL,
    stride integer NOT NULL,
    frames jsonb NOT NULL,
    elapsed_ms integer NOT NULL,
    pairs jsonb NOT NULL DEFAULT '[]',
    source_folder text,
    source_fingerprint text,
    variant text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX selection_variant ON selections(owner,dataset,fingerprint,start_index,stride,variant);
CREATE TABLE reconstructions (
    id uuid PRIMARY KEY,
    selection_id uuid NOT NULL REFERENCES selections(id),
    status text NOT NULL DEFAULT 'queued',
    progress jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recent_runs ON reconstructions(selection_id,created_at DESC);

CREATE TABLE IF NOT EXISTS sampling_cache (
    owner uuid NOT NULL REFERENCES profiles(id),
    dataset text NOT NULL,
    fingerprint text NOT NULL,
    digest text NOT NULL,
    state jsonb NOT NULL,
    PRIMARY KEY (owner,dataset,fingerprint,digest)
);
