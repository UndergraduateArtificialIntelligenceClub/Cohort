// Aspect ratio: keeps a picture or embed at a fixed shape while it resizes. Usage: ui.shadcn.com/docs/components/aspect-ratio
import { AspectRatio as AspectRatioPrimitive } from "radix-ui"

function AspectRatio({
  ...props
}: React.ComponentProps<typeof AspectRatioPrimitive.Root>) {
  return <AspectRatioPrimitive.Root data-slot="aspect-ratio" {...props} />
}

export { AspectRatio }
