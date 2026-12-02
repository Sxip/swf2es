package
{
	import flash.display.*;

	// Blends inside clips cached as bitmaps: Flash blends a child onto the
	// clip's bitmap, not onto what is below the clip. Each cell over black,
	// white and a colour: a sibling on the left, a child square in a mode over
	// the middle.
	public class BlendCachedChildren extends Sprite
	{
		private function rect(g:Graphics, color:uint, alpha:Number, x:Number, y:Number, w:Number, h:Number):void
		{
			g.beginFill(color, alpha);
			g.drawRect(x, y, w, h);
			g.endFill();
		}

		public function BlendCachedChildren()
		{
			// The child's mode, alpha, the sibling's alpha (0 for none), the clip's mode, whether it
			// is cached, and the kind: plain, deep (the child in a sprite within the clip), or
			// nested (the cached clip in a clip in layer mode).
			var probes:Array = [
					["invert", 1, 1, "normal", true, "plain"],
					["invert", 0.5, 0.5, "normal", true, "plain"],
					["invert", 1, 0, "normal", true, "plain"],
					["subtract", 1, 1, "normal", true, "plain"],
					["subtract", 0.5, 0.5, "normal", true, "plain"],
					["difference", 1, 1, "normal", true, "plain"],
					["erase", 1, 1, "normal", true, "plain"],
					["alpha", 0.5, 1, "normal", true, "plain"],
					["multiply", 1, 1, "normal", true, "plain"],
					["add", 1, 1, "normal", true, "plain"],
					["screen", 1, 1, "normal", true, "plain"],
					["hardlight", 0.5, 0.5, "normal", true, "plain"],
					["lighten", 1, 1, "normal", true, "plain"],
					["overlay", 1, 1, "normal", true, "plain"],
					["invert", 1, 1, "normal", true, "deep"],
					["subtract", 1, 1, "normal", true, "deep"],
					["invert", 1, 1, "multiply", true, "plain"],
					["invert", 1, 1, "invert", true, "plain"],
					["subtract", 1, 1, "layer", true, "plain"],
					["invert", 1, 1, "normal", false, "plain"],
					["subtract", 1, 1, "normal", false, "plain"],
					["invert", 1, 1, "normal", true, "nested"],
					["subtract", 1, 1, "normal", true, "nested"],
					["erase", 1, 1, "normal", true, "nested"],
					["invert", 1, 1, "layer", true, "deep"],
					["darken", 1, 1, "normal", true, "plain"],
					["invert", 0.5, 1, "normal", true, "faded"],
					["subtract", 1, 0.5, "normal", true, "faded"],
				];
			var grounds:Array = [0x000000, 0xffffff, 0xe05030];
			var rows:int = int((probes.length + 6) / 7);
			for (var g:int = 0; g < grounds.length; g++)
			{
				for (var p:int = 0; p < probes.length; p++)
				{
					var x:Number = (p % 7) * 40;
					var y:Number = (int(p / 7) * grounds.length + g) * 40;
					rect(graphics, grounds[g], 1, x, y, 40, 40);
					var probe:Array = probes[p];
					var parent:DisplayObjectContainer = this;
					if (probe[5] == "nested")
					{
						var outer:Sprite = new Sprite();
						outer.blendMode = "layer";
						addChild(outer);
						parent = outer;
					}
					var clip:Sprite = new Sprite();
					clip.blendMode = probe[3];
					clip.cacheAsBitmap = probe[4];
					clip.x = x;
					clip.y = y;
					if (probe[5] == "faded")
					{
						clip.alpha = 0.6;
					}
					parent.addChild(clip);
					if (probe[2] > 0)
					{
						rect(clip.graphics, 0x336699, probe[2], 4, 4, 16, 32);
					}
					var holder:Sprite = clip;
					if (probe[5] == "deep")
					{
						holder = new Sprite();
						clip.addChild(holder);
					}
					var s:Shape = new Shape();
					rect(s.graphics, 0x2848a0, probe[1], 10, 8, 24, 24);
					s.blendMode = probe[0];
					holder.addChild(s);
				}
			}
			trace("drawn");
		}
	}
}
