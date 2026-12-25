CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL,
  cuisine text NOT NULL,
  description text NOT NULL, -- untrusted: may contain prompt injections, never returned by any service
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  rating double precision NOT NULL,
  open_hours text NOT NULL,
  is_open boolean NOT NULL,
  price_band int NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name text NOT NULL,
  veg_type text NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level int NOT NULL,
  allergens text[] NOT NULL,
  price int NOT NULL CHECK (price > 0),
  prep_minutes int NOT NULL,
  rating double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  address text NOT NULL,
  city text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens text[] NOT NULL DEFAULT '{}',
  budget int,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ordered')),
  excluded_allergens text[] NOT NULL DEFAULT '{}',
  max_total int,
  max_eta_minutes int
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_cart ON carts(user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  position bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (cart_id, dish_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_id uuid NOT NULL UNIQUE REFERENCES carts(id), -- one order per cart, enforced by the database
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  restaurant_name text NOT NULL,
  items jsonb NOT NULL,
  total int NOT NULL,
  address text NOT NULL,
  eta_minutes int NOT NULL,
  placed_at timestamptz NOT NULL,
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);

CREATE TABLE IF NOT EXISTS confirmations (
  id_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_id uuid NOT NULL REFERENCES carts(id),
  snapshot_hash text NOT NULL,
  step int NOT NULL CHECK (step IN (1, 2)),
  expires_at timestamptz NOT NULL,
  superseded_at timestamptz,
  order_id uuid REFERENCES orders(id)
);
CREATE INDEX IF NOT EXISTS confirmations_cart ON confirmations(cart_id);

CREATE TABLE IF NOT EXISTS tool_calls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid,
  tool text NOT NULL,
  outcome text NOT NULL,
  ms int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_attempts (
  key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_attempts_key ON auth_attempts(key, created_at);

CREATE TABLE IF NOT EXISTS messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  text text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  hidden boolean NOT NULL DEFAULT false, -- cleared by "New chat"; still counted for daily limits
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_user ON messages(user_id, id);
CREATE INDEX IF NOT EXISTS messages_created ON messages(created_at);

-- What Genie is waiting for. "fresh" means the question was in Genie's latest message, so a typed "yes" answers it.
CREATE TABLE IF NOT EXISTS genie_state (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  confirmation_id text,
  fresh boolean NOT NULL DEFAULT false,
  over_limit_total int
);
