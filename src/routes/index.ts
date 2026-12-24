import { Router } from "express";
import { adminRouter } from "./admin.routes.js";
import { categoryRouter } from "./category.routes.js";
import { listingRouter } from "./listing.routes.js";

export const apiRouter = Router();

apiRouter.use("/categories", categoryRouter);
apiRouter.use("/listings", listingRouter);
apiRouter.use("/admin", adminRouter);
