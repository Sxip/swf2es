package
{
	import flash.display.*;
	import flash.filters.*;

	// What BlendFreshKept draws, where adl draws otherwise. A glow's bitmap
	// is a pixel wider in adl than the glow reaches, and adl reads the pixel
	// under its clear edge as the invert left it. adl reads so the gap
	// between the fills of a clip kept as a bitmap, where swf2es keeps what
	// is under a layer's clear pixels, or draws the fills of a normal clip
	// straight onto the layer. Objects placed between pixels or turned have
	// edges adl draws otherwise, as it does those of the same objects in a
	// normal clip (the last two cells).
	public class BlendFreshKeptGap extends Sprite
	{
		private function rect(g:Graphics, color:uint, alpha:Number, x:Number, y:Number, w:Number, h:Number):void
		{
			g.beginFill(color, alpha);
			g.drawRect(x, y, w, h);
			g.endFill();
		}

		// mode, colour, alpha, kind: a shape; "glow", "glow6" or "blur", a
		// filtered clip of one; "group", a clip kept as a bitmap of two
		// fills, "split" of two that leave a gap between them; "frac", a
		// shape placed between pixels; "turn", one turned.
		private function object(o:Array, place:Array):DisplayObject
		{
			var kind:String = o[3];
			var w:Number = place[2];
			var h:Number = place[3];
			var s:Shape = new Shape();
			var d:DisplayObject = s;
			switch (kind)
			{
				case "turn":
					rect(s.graphics, o[1], o[2], -w / 2, -h / 2, w, h);
					s.x = place[0] + w / 2;
					s.y = place[1] + h / 2;
					s.rotation = 20;
					break;
				case "frac":
					rect(s.graphics, o[1], o[2], 0, 0, w, h);
					s.x = place[0] + 0.4;
					s.y = place[1] + 0.3;
					break;
				case "group":
				case "split":
					var gap:Number = kind == "split" ? 6 : 0;
					rect(s.graphics, o[1], o[2], place[0], place[1], w, h / 2 - gap);
					rect(s.graphics, 0x40a060, o[2], place[0], place[1] + h / 2 + gap, w, h / 2 - gap);
					var group:Sprite = new Sprite();
					group.addChild(s);
					group.cacheAsBitmap = true;
					d = group;
					break;
				case "glow":
				case "glow6":
				case "blur":
					rect(s.graphics, o[1], o[2], place[0], place[1], w, h);
					var filtered:Sprite = new Sprite();
					filtered.addChild(s);
					var glow:Number = kind == "glow6" ? 6 : 4;
					filtered.filters = kind == "blur" ? [new BlurFilter(4, 4)] : [new GlowFilter(0x60c0e0, 1, glow, glow, 2)];
					d = filtered;
					break;
				default:
					rect(s.graphics, o[1], o[2], place[0], place[1], w, h);
			}
			d.blendMode = o[0];
			return d;
		}

		public function BlendFreshKeptGap()
		{
			// The clip's mode, then each object: mode, colour, alpha, kind.
			var probes:Array = [
					["layer", [["invert", 0x2848a0, 1, ""], ["normal", 0xc08040, 1, "glow"]]],
					["layer", [["invert", 0x2848a0, 1, ""], ["normal", 0xc08040, 1, "glow6"]]],
					["layer", [["invert", 0x2848a0, 1, ""], ["add", 0xc08040, 1, "split"]]],
					["layer", [["invert", 0x2848a0, 1, ""], ["normal", 0xc08040, 1, "split"]]],
					["layer", [["invert", 0x2848a0, 1, "frac"], ["invert", 0x2848a0, 1, "frac"]]],
					["layer", [["invert", 0x2848a0, 1, "turn"], ["invert", 0x2848a0, 1, "turn"]]],
					["layer", [["invert", 0x2848a0, 1, "turn"], ["screen", 0xc08040, 1, "turn"]]],
					["layer", [["subtract", 0x2848a0, 1, "frac"], ["difference", 0xc08040, 1, "frac"]]],
					["normal", [["normal", 0x2848a0, 1, "turn"], ["normal", 0xc08040, 1, "turn"]]],
					["normal", [["normal", 0x2848a0, 1, "frac"], ["normal", 0xc08040, 1, "frac"]]],
				];
			var places:Array = [[4, 4, 20, 32], [14, 4, 20, 32]];
			for (var g:int = 0; g < 2; g++)
			{
				for (var p:int = 0; p < probes.length; p++)
				{
					var x:Number = (p % 7) * 40;
					var y:Number = (int(p / 7) * 2 + g) * 40;
					rect(graphics, g ? 0xffffff : 0x000000, 1, x, y, 40, 40);
					var layer:Sprite = new Sprite();
					layer.blendMode = probes[p][0];
					layer.x = x;
					layer.y = y;
					addChild(layer);
					for (var k:int = 0; k < probes[p][1].length; k++)
					{
						layer.addChild(object(probes[p][1][k], places[k]));
					}
				}
			}
			trace("drawn");
		}
	}
}
