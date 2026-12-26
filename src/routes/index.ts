import { Router } from "express";
import { adminRouter } from "./admin.routes.js";
import { categoryRouter } from "./category.routes.js";
import { listingRouter } from "./listing.routes.js";
import { profileRouter } from "./profile.routes.js";
import { sellerRouter } from "./seller.routes.js";

export const apiRouter = Router();

apiRouter.use("/categories", categoryRouter);
apiRouter.use("/listings", listingRouter);
apiRouter.use("/seller-applications", sellerRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/admin", adminRouter);
