-- Moka menjual MAKLON DTF per meter (qty 4 = 4 meter), bukan per cm.
UPDATE skus SET unit = 'meter' WHERE code = 'SDP-DTF-MKL-CM' AND unit = 'cm';
