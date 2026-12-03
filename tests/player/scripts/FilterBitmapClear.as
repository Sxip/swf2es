package
{
	import flash.display.*;
	import flash.events.Event;
	import flash.filters.*;

	// The clear pixels of the bitmap adl draws a display object's filters
	// into, which reaches past what they draw: a glow of 4 a pixel past its
	// blur, a blur of 6 at quality 2 to 7, one of 8 at quality 3 to 11. In
	// a clip drawn as a layer, a filtered child in alpha mode clears what is
	// under all of that bitmap, and a child over an inverted shape drawn as
	// it is reads it as white under all of it. Each cell over grey in alpha
	// mode, then over an inverted square over black and over white; those
	// marked changing are drawn again each frame, the rest kept from the
	// second on. In a SWF of 5 frames the cells are placed between pixels,
	// where adl's bitmap of their filters runs from the pixel the object's
	// left edge lies on to the one its right edge lies on, padded.
	public class FilterBitmapClear extends MovieClip
	{
		// The changing cells' children, with their colour and shape.
		private var _changing:Array = [];

		private function rect(g:Graphics, color:uint, x:Number, y:Number, w:Number, h:Number):void
		{
			g.beginFill(color);
			g.drawRect(x, y, w, h);
			g.endFill();
		}

		private function filterOf(kind:String, blur:Number, quality:int):BitmapFilter
		{
			switch (kind)
			{
				case "blur":
					return new BlurFilter(blur, blur, quality);
				case "glow":
					return new GlowFilter(0x000000, 1, blur, blur, 2, quality);
				case "knockout":
					return new GlowFilter(0x000000, 1, blur, blur, 1, quality, false, true);
				case "shadow":
					return new DropShadowFilter(0, 45, 0x000000, 1, blur, blur, 1, quality);
				case "bevel":
					return new BevelFilter(0, 45, 0xffffff, 1, 0x000000, 1, blur, blur, 1, quality, "outer");
				case "gradient":
					return new GradientGlowFilter(0, 45, [0x000000, 0x000000], [0, 1], [0, 255], blur, blur, 1, quality, "outer");
				default:
					return new ColorMatrixFilter([0.5, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 1, 0]);
			}
		}

		// A square of 10, or an L of its left and bottom halves where
		// `notched`, whose bitmap's top right quarter is clear.
		private function draw(g:Graphics, color:uint, notched:Boolean):void
		{
			g.clear();
			g.beginFill(color);
			if (notched)
			{
				g.drawRect(0, 0, 5, 10);
				g.drawRect(5, 5, 5, 5);
			}
			else
			{
				g.drawRect(0, 0, 10, 10);
			}
			g.endFill();
		}

		// A filtered child of a square, or an L where `notched`, at x, y in
		// its clip, moved by `offset` across and twice that down and scaled
		// by `scale`; with a child of its own in layer mode where `nested`,
		// which draws its filters' bitmap in place.
		private function filtered(p:Array, color:uint, x:Number, y:Number):Sprite
		{
			var s:Sprite = new Sprite();
			draw(s.graphics, color, p[3]);
			if (p[7])
			{
				_changing.push([s, color, p[3]]);
			}

			if (p[6])
			{
				var nested:Shape = new Shape();
				rect(nested.graphics, color, 2, 2, 6, 6);
				nested.blendMode = BlendMode.LAYER;
				s.addChild(nested);
			}
			s.filters = [filterOf(p[0], p[1], p[2])];
			s.x = x + p[4];
			s.y = y + p[4] * 2;
			s.scaleX = s.scaleY = p[5];
			return s;
		}

		private function cellAt(i:int):Sprite
		{
			var layer:Sprite = new Sprite();
			layer.blendMode = BlendMode.LAYER;
			layer.x = (i % 7) * 40;
			layer.y = int(i / 7) * 40;
			addChild(layer);
			return layer;
		}

		// Each cell in alpha mode: kind, blur, quality, notched, offset,
		// scale, nested, changing.
		private function clearedCells(fractional:Boolean):Array
		{
			if (fractional)
			{
				return [
						["glow", 4, 1, false, 0.3, 1, false, false],
						["glow", 6, 1, false, 0.7, 1, false, false],
						["blur", 5, 1, false, 0.5, 1, false, false],
						["blur", 6, 2, false, 0.25, 1, false, false],
						["glow", 4, 1, true, 0.3, 1, false, true],
						["matrix", 4, 1, true, 0.3, 1, false, false],
					];
			}

			return [
					["glow", 4, 1, false, 0, 1, false, false],
					["glow", 6, 1, false, 0, 1, false, false],
					["glow", 8, 2, false, 0, 1, false, false],
					["blur", 6, 2, false, 0, 1, false, false],
					["blur", 8, 3, false, 0, 1, false, false],
					["knockout", 4, 1, false, 0, 1, false, false],
					["shadow", 5, 1, false, 0, 1, false, false],
					["bevel", 4, 1, false, 0, 1, false, false],
					["gradient", 4, 1, false, 0, 1, false, false],
					["blur", 4, 1, true, 0, 1, false, false],
					["matrix", 4, 1, true, 0, 1, false, false],
					["glow", 4, 1, false, 0, 1.6, false, false],
					["glow", 4, 1, false, 0, 1, false, true],
					["blur", 6, 2, false, 0, 1, false, true],
					["glow", 4, 1, false, 0, 1, true, false],
					["blur", 6, 2, false, 0, 1, true, true],
				];
		}

		// Each cell over an inverted square, which a later blend reads as white.
		private function readCells(fractional:Boolean):Array
		{
			if (fractional)
			{
				return [
						["glow", 4, 1, false, 0.3, 1, false, false],
						["blur", 6, 2, false, 0.7, 1, false, true],
					];
			}

			return [
					["glow", 4, 1, false, 0, 1, false, false],
					["glow", 6, 1, false, 0, 1, false, false],
					["blur", 6, 2, false, 0, 1, false, false],
					["glow", 4, 1, false, 0, 1, false, true],
					["blur", 6, 2, false, 0, 1, true, false],
				];
		}

		public function FilterBitmapClear()
		{
			var fractional:Boolean = totalFrames == 5;
			var cleared:Array = clearedCells(fractional);
			var i:int = 0;
			for (var c:int = 0; c < cleared.length; c++)
			{
				var layer:Sprite = cellAt(i++);
				rect(layer.graphics, 0x808080, 1, 1, 38, 38);
				var child:Sprite = filtered(cleared[c], 0x000000, 15, 15);
				child.blendMode = BlendMode.ALPHA;
				layer.addChild(child);
			}

			var read:Array = readCells(fractional);
			i = Math.ceil(i / 7) * 7;
			for (var g:int = 0; g < 2; g++)
			{
				for (var r:int = 0; r < read.length; r++)
				{
					var over:Sprite = cellAt(i++);
					rect(graphics, g ? 0xffffff : 0x000000, over.x, over.y, 40, 40);
					var inverted:Shape = new Shape();
					rect(inverted.graphics, 0x2848a0, 4, 4, 20, 32);
					inverted.blendMode = BlendMode.INVERT;
					over.addChild(inverted);
					var top:Sprite = filtered(read[r], 0xc08040, 17, 15);
					over.addChild(top);
				}
			}

			addEventListener(Event.ENTER_FRAME, redraw);
			trace("drawn");
		}

		// The changing cells drawn again, alike, so that none is kept.
		private function redraw(e:Event):void
		{
			for (var i:int = 0; i < _changing.length; i++)
			{
				var c:Array = _changing[i];
				draw(c[0].graphics, c[1], c[2]);
			}
		}
	}
}
