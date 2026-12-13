-- Un ejercicio cerrado no admite asientos, los escriba quien los escriba. La aplicación ya revisa el
-- período, pero entre esa revisión y el registro se puede bloquear el mes y cerrar el año.
--
-- La llave del bloqueo entre el cierre (exclusivo) y quien registra (compartido).
CREATE FUNCTION bloqueo_cierre(empresa uuid, anio int) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT hashtextextended('cierre:' || empresa::text || ':' || anio::text, 0) $$;
--> statement-breakpoint
CREATE FUNCTION exigir_ejercicio_abierto() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  anios int[] := '{}';
  a int;
BEGIN
  -- El asiento de cierre y el de reapertura son del propio ejercicio. La copia de prueba de una
  -- empresa (queries/copia-empresa.ts) repite asientos de años ya cerrados.
  IF NEW.documento_origen_tabla IS NOT DISTINCT FROM 'cierres_ejercicio'
     OR current_setting('erp.copiando_empresa', true) = 'si' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.fecha = OLD.fecha AND NEW.estado = OLD.estado THEN
      RETURN NEW;
    END IF;
    IF OLD.estado = 'contabilizado' THEN
      anios := anios || extract(year FROM OLD.fecha)::int;
    END IF;
  END IF;
  IF NEW.estado = 'contabilizado' THEN
    anios := anios || extract(year FROM NEW.fecha)::int;
  END IF;
  FOR a IN SELECT DISTINCT x FROM unnest(anios) AS x ORDER BY x LOOP
    -- Espera a un cierre en curso; con READ COMMITTED, la consulta siguiente ya lo ve.
    PERFORM pg_advisory_xact_lock_shared(bloqueo_cierre(NEW.empresa_id, a));
    IF EXISTS (SELECT 1 FROM cierres_ejercicio c WHERE c.empresa_id = NEW.empresa_id AND c.anio = a AND c.estado = 'contabilizado') THEN
      RAISE EXCEPTION USING ERRCODE = 'ERP01',
        MESSAGE = format('El ejercicio %s está cerrado y no admite asientos. Reábrelo primero en Cierre de ejercicio.', a);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER asientos_ejercicio_abierto
  BEFORE INSERT OR UPDATE OF fecha, estado ON "asientos_contables"
  FOR EACH ROW EXECUTE FUNCTION exigir_ejercicio_abierto();
