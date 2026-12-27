import { Router } from "express";
import { adminRouter } from "./admin.routes.js";
import { assistantRouter } from "./assistant.routes.js";
import { categoryRouter } from "./category.routes.js";
import { listingRouter } from "./listing.routes.js";
import { orderRouter } from "./order.routes.js";
import { paymentRouter } from "./payment.routes.js";
import { profileRouter } from "./profile.routes.js";
import { reviewRouter } from "./review.routes.js";
import { sellerRouter } from "./seller.routes.js";
import { sellerOrderRouter } from "./seller-order.routes.js";
import { sellerPublicRouter } from "./seller-public.routes.js";
import { sellerReviewRouter } from "./seller-review.routes.js";

export const apiRouter = Router();

apiRouter.use("/assistant", assistantRouter);
apiRouter.use("/categories", categoryRouter);
apiRouter.use("/listings", listingRouter);
apiRouter.use("/orders", orderRouter);
apiRouter.use("/payments", paymentRouter);
apiRouter.use("/reviews", reviewRouter);
apiRouter.use("/sellers", sellerPublicRouter);
apiRouter.use("/seller/orders", sellerOrderRouter);
apiRouter.use("/seller/reviews", sellerReviewRouter);
apiRouter.use("/seller-applications", sellerRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/admin", adminRouter);
