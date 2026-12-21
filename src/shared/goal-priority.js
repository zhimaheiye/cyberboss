const priorities = {focus:'主攻', maintain:'维持', unset:'未定', later:'暂放'};
const order = Object.keys(priorities);
const priorityRank = goal => order.indexOf(goal.priority || 'unset');
module.exports = {priorities,priorityRank};
