package
{
	import flash.display.*;
	import flash.filters.*;
	import flash.geom.*;

	// Filtered objects drawn into bitmaps at low, medium and high quality,
	// which sample each pixel once, 2 by 2 and 4 by 4: adl filters what it
	// draws into a bitmap at the bitmap's pixels at each, whatever it samples
	// their edges at. Every subject is a square with a smaller one on it or,
	// for two, a hole between pixels, whose edges cover pixels in part; the
	// squares stand on whole pixels, as adl's bitmap of a filtered object
	// between pixels is another matter (the filter-bitmap-clear-fractional
	// case). Two rows of them a quality, each in a bitmap of its own shown
	// as it is. Every other one is drawn with a colour transform, which the
	// draw then composites by, read back, where the rest stay on the GPU.
	public class FiltersDrawQuality extends Sprite
	{
		private static const QUALITIES:Array = [StageQuality.LOW, StageQuality.MEDIUM, StageQuality.HIGH];
		private static const SUBJECTS:int = 16;
		private static const ACROSS:int = 8;

		private function art(filters:Array, alpha:Number = 1, dx:Number = 0, dy:Number = 0, hole:Boolean = false):Shape
		{
			const s:Shape = new Shape();
			s.graphics.beginFill(0x00aa00, alpha);
			s.graphics.drawRect(-12, -12, 24, 24);
			if (hole)
			{
				// A hole between pixels, its edges' pixels covered in part.
				s.graphics.drawRect(-4.3, -3.7, 8, 8);
				s.graphics.endFill();
			}
			else
			{
				s.graphics.endFill();
				s.graphics.beginFill(0xffcc00, alpha);
				s.graphics.drawRect(-4, -4, 8, 8);
				s.graphics.endFill();
			}

			s.x = 32 + dx;
			s.y = 32 + dy;
			s.filters = filters;
			return s;
		}

		private function holding(child:DisplayObject):Sprite
		{
			const holder:Sprite = new Sprite();
			holder.addChild(child);
			return holder;
		}

		private function subject(k:int):DisplayObject
		{
			const spread:Array = [0, 128, 255];
			switch (k)
			{
				case 0:
					return holding(art([new BlurFilter(4, 4, 1)]));
				case 1:
					return holding(art([new BlurFilter(8, 2, 3)]));
				case 2:
					return holding(art([new GlowFilter(0xff0000, 1, 6, 6, 2, 1)]));
				case 3:
					return holding(art([new GlowFilter(0xffff00, 1, 8, 8, 3, 1, true)]));
				case 4:
					return holding(art([new GlowFilter(0xff0000, 1, 6, 6, 2, 1, false, true)], 1, 0, 0, true));
				case 5:
					// The object drawn itself, filtered.
					return art([new GlowFilter(0x0000ff, 0.5, 10, 10, 1, 2)]);
				case 6:
					return holding(art([new DropShadowFilter(4, 45, 0, 1, 4, 4, 1, 1)], 0.6));
				case 7:
					return holding(art([new BevelFilter(4, 30, 0xffffff, 1, 0, 1, 6, 6, 2, 2)]));
				case 8:
					return holding(art([new GradientGlowFilter(4, 45, [0xff0000, 0x00ff00, 0x0000ff], [1, 1, 1], spread, 6, 6, 1, 1, "outer")]));
				case 9:
					return holding(art([new GradientBevelFilter(4, 45, [0xffffff, 0xff0000, 0], [1, 0, 1], spread, 4, 4, 1, 1, "full")]));
				case 10:
					return holding(art([new ConvolutionFilter(3, 3, [1, 2, 1, 2, 4, 2, 1, 2, 1], 16)]));
				case 11:
					// Less alpha, which takes more of a pixel covered in part than of its samples.
					return holding(art([new ColorMatrixFilter([0.5, 0, 0, 0, 100, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, -64])], 1, 0, 0, true));
				case 12:
					return holding(art([new BlurFilter(3, 3, 1), new GlowFilter(0xff00ff, 1, 4, 4, 2, 1)], 0.6));
				case 13:
					return nested();
				case 14:
					return blended();
			}

			return masked();
		}

		// A filtered object in a filtered object, with one that is not.
		private function nested():DisplayObject
		{
			const inner:Shape = art([new GlowFilter(0xff0000, 1, 4, 4, 2, 1)], 1, -10, -6);
			inner.scaleX = inner.scaleY = 0.5;
			const plain:Shape = art([], 1, 10, 6);
			plain.scaleX = plain.scaleY = 0.5;
			const outer:Sprite = new Sprite();
			outer.addChild(inner);
			outer.addChild(plain);
			outer.filters = [new DropShadowFilter(5, 60, 0x000080, 0.8, 5, 5, 1, 1)];
			return holding(outer);
		}

		// A filtered object holding one in a blend mode, which is a layer in the filters' own.
		private function blended():DisplayObject
		{
			const over:Shape = art([], 1, 6, 6);
			over.blendMode = BlendMode.MULTIPLY;
			const outer:Sprite = new Sprite();
			outer.addChild(art([], 1, -4, -4));
			outer.addChild(over);
			outer.filters = [new GlowFilter(0xff0000, 1, 6, 6, 2, 1)];
			return holding(outer);
		}

		// A filtered object under a mask beside it, which clips it before its filters run.
		private function masked():DisplayObject
		{
			const object:Shape = art([new GlowFilter(0x0000ff, 1, 6, 6, 2, 1)]);
			const mask:Shape = new Shape();
			mask.graphics.beginFill(0);
			mask.graphics.drawRect(16, 16, 22, 32);
			mask.graphics.endFill();
			const holder:Sprite = holding(object);
			holder.addChild(mask);
			object.mask = mask;
			return holder;
		}

		public function FiltersDrawQuality()
		{
			for (var q:int = 0; q < QUALITIES.length; q++)
			{
				for (var k:int = 0; k < SUBJECTS; k++)
				{
					const data:BitmapData = new BitmapData(64, 64, false, 0x808080);
					const drawn:DisplayObject = subject(k);
					// The object drawn itself goes where the matrix puts it.
					const m:Matrix = k == 5 ? new Matrix(1, 0, 0, 1, drawn.x, drawn.y) : null;
					data.drawWithQuality(drawn, m, k % 2 == 1 ? new ColorTransform() : null, null, null, false, QUALITIES[q]);
					const b:Bitmap = new Bitmap(data);
					b.x = (k % ACROSS) * 66;
					b.y = (q * 2 + int(k / ACROSS)) * 66;
					addChild(b);
				}
			}

			trace("drawn");
		}
	}
}
