
const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
           
        },

        subCategories: {
            type: [String],
            validate: {
                validator: function (items) {
                    return items.length > 0 &&
                        items.every(item => item.trim().length > 0);
                },
                message: 'At least one valid subcategory is required.'
            }
        },

        description: {
            type: String,
            default: '',
            trim: true
        },

        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true }
);

categorySchema.index(
    { name: 1 },
    { unique: true }
);

const Categories = mongoose.model('Category', categorySchema);
module.exports = Categories