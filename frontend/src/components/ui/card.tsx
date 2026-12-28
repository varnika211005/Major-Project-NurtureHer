import { HTMLAttributes } from "react";
import { HTMLMotionProps, motion } from "framer-motion";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "card-motion gradient-border surface-shine rounded-card bg-surface/85 p-5 shadow-card backdrop-blur-2xl md:p-6",
        className,
      )}
      {...props}
    />
  );
}

export function MotionCard({ className, ...props }: HTMLMotionProps<"div">) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -3 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className={cn(
        "gradient-border surface-shine rounded-card bg-surface/85 p-5 shadow-card backdrop-blur-2xl md:p-6",
        className,
      )}
      {...props}
    />
  );
}
