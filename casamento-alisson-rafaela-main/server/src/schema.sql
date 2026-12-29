CREATE TABLE IF NOT EXISTS gifts (
  id serial PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_cents integer NOT NULL CHECK (price_cents > 0),
  -- open = várias pessoas podem contribuir e o convidado escolhe o valor
  open boolean NOT NULL DEFAULT false,
  -- quotas = em quantas cotas o valor total é dividido; nulo = uma pessoa dá o presente inteiro
  quotas integer CHECK (quotas BETWEEN 2 AND 500),
  photo text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT open OR quotas IS NULL)
);

CREATE TABLE IF NOT EXISTS reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_id integer NOT NULL REFERENCES gifts(id),
  guest_name text NOT NULL,
  payer_name text,
  message text NOT NULL DEFAULT '',
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  quotas integer NOT NULL DEFAULT 1 CHECK (quotas > 0),
  status text NOT NULL CHECK (status IN ('reserved','awaiting','confirmed','rejected','cancelled','expired')),
  exclusive boolean NOT NULL,
  -- late = avisou o Pix depois do prazo, quando outro convidado já tinha reservado
  late boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  claimed_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Garante no banco que um presente único só tenha uma reserva ativa.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_reservation
  ON reservations (gift_id)
  WHERE exclusive AND status IN ('reserved','awaiting','confirmed');

CREATE TABLE IF NOT EXISTS admins (
  username text PRIMARY KEY,
  password_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  username text NOT NULL REFERENCES admins(username) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
