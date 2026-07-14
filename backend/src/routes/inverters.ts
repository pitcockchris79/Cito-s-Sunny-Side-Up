/**
 * routes/inverters.ts — inverter CRUD.
 */

import { Router } from "express";
import { z } from "zod";
import { Auth } from "../auth.js";
import type { Db } from "../db.js";
import { InverterInput } from "../zodSchemas.js";
import { ah, HttpError } from "../httpError.js";

export function invertersRouter(db: Db, auth: Auth): Router {
  const r = Router();
  const IdParam = z.object({ id: z.coerce.number().int().positive() });

  const list = (_req: any, res: any) => {
    res.json({ ok: true, inverters: db.listInverters() });
  };

  const create = (req: any, res: any) => {
    const input = InverterInput.parse(req.body);
    const inv = db.insertInverter({
      name: input.name,
      model: input.model ?? null,
      driver: input.driver ?? null,
      host: input.host ?? null,
      port: input.port ?? null,
      unit_id: input.unit_id ?? null,
    });
    res.status(201).json({ ok: true, inverter: inv });
  };

  const remove = (req: any, res: any) => {
    const { id } = IdParam.parse(req.params);
    const ok = db.deleteInverter(id);
    if (!ok) throw new HttpError(404, "not_found", `Inverter ${id} does not exist`);
    res.json({ ok: true, deleted: id });
  };

  r.get("/",    auth.requireUser, ah(list));
  r.post("/",   auth.requireUser, ah(create));
  r.delete("/:id", auth.requireUser, ah(remove));
  return r;
}
